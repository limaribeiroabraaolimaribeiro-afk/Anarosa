alter table public.store_admins add column access_role text;
update public.store_admins set access_role='legacy_admin';
alter table public.store_admins alter column access_role set default 'unassigned', alter column access_role set not null;
alter table public.store_admins add constraint store_admins_access_role_check check(access_role in ('legacy_admin','owner','manager','employee','unassigned'));
create function gestao_security_internal.role_allowed(p_role text,p_endpoint text,p_method text)
returns boolean language sql immutable set search_path=pg_catalog as $$
select case
when p_role in ('legacy_admin','owner') then true
when p_role in ('manager','employee') then
 (p_method='GET' and p_endpoint in ('admin-dashboard-summary','admin-products','admin-orders','admin-customers','admin-stock-history','admin-deposits','admin-security-history','admin-team'))
 or (p_method='POST' and p_endpoint='admin-stock-adjust')
 or (p_role='manager' and ((p_method='GET' and p_endpoint in ('admin-product-detail','admin-categories')) or (p_method='POST' and p_endpoint in ('admin-product-create','admin-product-update','admin-product-merchandising','admin-product-situacao','admin-product-image-upload','admin-product-video-upload'))))
else false end
$$;
revoke all on function gestao_security_internal.role_allowed(text,text,text) from public,anon,authenticated;
grant execute on function gestao_security_internal.role_allowed(text,text,text) to service_role;
create function gestao_security_internal.check_session_v3(p_user uuid,p_session uuid,p_aal text,p_endpoint text,p_method text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb; role_name text;
begin
 if current_setting('role',true) is distinct from 'service_role' then return jsonb_build_object('ok',false,'reason','forbidden'); end if;
 result:=gestao_security_internal.check_session_v2(p_user,p_session,p_aal);
 if result->>'ok' is distinct from 'true' then return result; end if;
 select access_role into role_name from public.store_admins where user_id=p_user and active;
 if not coalesce(gestao_security_internal.role_allowed(role_name,p_endpoint,p_method),false) then
 return jsonb_build_object('ok',false,'reason','forbidden'); end if;
 return result||jsonb_build_object('role',role_name);
end $$;
revoke all on function gestao_security_internal.check_session_v3(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function gestao_security_internal.check_session_v3(uuid,uuid,text,text,text) to service_role;
create function public.gestao_session_check_v3(p_user uuid,p_session uuid,p_aal text,p_endpoint text,p_method text)
returns jsonb language sql security invoker set search_path=pg_catalog as $$ select gestao_security_internal.check_session_v3(p_user,p_session,p_aal,p_endpoint,p_method) $$;
revoke all on function public.gestao_session_check_v3(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.gestao_session_check_v3(uuid,uuid,text,text,text) to service_role;
-- Older bundles must not bypass permissions; they retain access only for existing full administrators.
create or replace function public.gestao_session_check_v2(p_user uuid,p_session uuid,p_aal text)
returns jsonb language sql security invoker set search_path=pg_catalog as $$ select gestao_security_internal.check_session_v3(p_user,p_session,p_aal,'legacy','GET') $$;
create or replace function public.gestao_session_check_v1(p_user uuid,p_session uuid)
returns jsonb language sql security invoker set search_path=pg_catalog as $$ select gestao_security_internal.check_session_v3(p_user,p_session,null,'legacy','GET') $$;
create table gestao_security_internal.team_events (
 id bigint generated always as identity primary key,
 actor uuid not null, target uuid not null, event text not null,
 role_name text not null, occurred_at timestamptz not null default now()
);
alter table gestao_security_internal.team_events enable row level security;
revoke all on gestao_security_internal.team_events from public,anon,authenticated,service_role;
create function gestao_security_internal.team_change(p_actor uuid,p_target uuid,p_role text,p_active boolean,p_name text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare existing text; verified_email text;
begin
 if current_setting('role',true) is distinct from 'service_role' or p_actor=p_target or p_role not in ('manager','employee') or p_active is null then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('gestao_team_change',0));
 if not exists(select 1 from public.store_admins where user_id=p_actor and active and access_role in ('owner','legacy_admin')) then return false; end if;
 select access_role into existing from public.store_admins where user_id=p_target;
 if existing is not null and existing not in ('manager','employee') then return false; end if;
 select email into verified_email from auth.users where id=p_target and email_confirmed_at is not null;
 if verified_email is null then return false; end if;
 insert into public.store_admins(user_id,email,name,active,access_role) values(p_target,verified_email,p_name,p_active,p_role)
 on conflict(user_id) do update set access_role=excluded.access_role,active=excluded.active,name=excluded.name,updated_at=now();
 insert into gestao_security_internal.team_events(actor,target,event,role_name) values(p_actor,p_target,case when p_active then 'authorize' else 'deactivate' end,p_role);
 return true;
end $$;
revoke all on function gestao_security_internal.team_change(uuid,uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function gestao_security_internal.team_change(uuid,uuid,text,boolean,text) to service_role;
create function public.gestao_team_change(p_actor uuid,p_target uuid,p_role text,p_active boolean,p_name text)
returns boolean language sql security invoker set search_path=pg_catalog as $$ select gestao_security_internal.team_change(p_actor,p_target,p_role,p_active,p_name) $$;
revoke all on function public.gestao_team_change(uuid,uuid,text,boolean,text) from public,anon,authenticated;
grant execute on function public.gestao_team_change(uuid,uuid,text,boolean,text) to service_role;
create function gestao_security_internal.find_team_user(p_actor uuid,p_email text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare uid uuid;
begin
 if current_setting('role',true) is distinct from 'service_role' or not exists(select 1 from public.store_admins where user_id=p_actor and active and access_role in ('owner','legacy_admin')) then return null; end if;
 select id into uid from auth.users where lower(email)=lower(p_email) and email_confirmed_at is not null limit 1;
 return uid;
end $$;
revoke all on function gestao_security_internal.find_team_user(uuid,text) from public,anon,authenticated;
grant execute on function gestao_security_internal.find_team_user(uuid,text) to service_role;
create function public.gestao_find_team_user(p_actor uuid,p_email text)
returns uuid language sql security invoker set search_path=pg_catalog as $$ select gestao_security_internal.find_team_user(p_actor,p_email) $$;
revoke all on function public.gestao_find_team_user(uuid,text) from public,anon,authenticated;
grant execute on function public.gestao_find_team_user(uuid,text) to service_role;