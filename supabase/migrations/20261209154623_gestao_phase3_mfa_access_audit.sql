-- Durable administrative access audit, retained independently of Auth sessions.
create table gestao_security_internal.access_events (
 event_id bigint generated always as identity primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 session_id uuid not null,
 event text not null check (event in ('session_started','revoked','idle','max_age','mfa_required')),
 occurred_at timestamptz not null default now(),
 unique(session_id,event)
);
alter table gestao_security_internal.access_events enable row level security;
revoke all on gestao_security_internal.access_events from public,anon,authenticated,service_role;
create index gestao_access_events_user_time on gestao_security_internal.access_events(user_id,occurred_at desc);
create function gestao_security_internal.check_session_v2(p_user uuid,p_session uuid,p_aal text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb; reason text;
begin
 if current_setting('role',true) is distinct from 'service_role' then
  return jsonb_build_object('ok',false,'reason','forbidden');
 end if;
 result:=gestao_security_internal.check_session_v1(p_user,p_session);
 if result->>'ok'='true' then
  if exists(select 1 from auth.mfa_factors where user_id=p_user and status='verified')
     and p_aal is distinct from 'aal2' then
   result:=jsonb_build_object('ok',false,'reason','mfa_required');
  else
   insert into gestao_security_internal.access_events(user_id,session_id,event)
   values(p_user,p_session,'session_started') on conflict(session_id,event) do nothing;
  end if;
 end if;
 reason:=result->>'reason';
 if reason in ('revoked','idle','max_age','mfa_required')
    and exists(select 1 from public.store_admins where user_id=p_user and active) then
  insert into gestao_security_internal.access_events(user_id,session_id,event)
  values(p_user,p_session,reason) on conflict(session_id,event) do nothing;
 end if;
 return result;
end;
$$;
revoke all on function gestao_security_internal.check_session_v2(uuid,uuid,text) from public,anon,authenticated;
grant execute on function gestao_security_internal.check_session_v2(uuid,uuid,text) to service_role;
create function public.gestao_session_check_v2(p_user uuid,p_session uuid,p_aal text)
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select gestao_security_internal.check_session_v2(p_user,p_session,p_aal); $$;
revoke all on function public.gestao_session_check_v2(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.gestao_session_check_v2(uuid,uuid,text) to service_role;
create function gestao_security_internal.access_history(p_user uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
begin
 if current_setting('role',true) is distinct from 'service_role'
    or not exists(select 1 from public.store_admins where user_id=p_user and active) then
  return '[]'::jsonb;
 end if;
 return coalesce((select jsonb_agg(to_jsonb(e) order by occurred_at desc) from
  (select event,occurred_at from gestao_security_internal.access_events
    where user_id=p_user and occurred_at>=now()-interval '90 days' order by occurred_at desc limit 50) e),'[]'::jsonb);
end;
$$;
revoke all on function gestao_security_internal.access_history(uuid) from public,anon,authenticated;
grant execute on function gestao_security_internal.access_history(uuid) to service_role;
create function public.gestao_access_history(p_user uuid)
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select gestao_security_internal.access_history(p_user); $$;
revoke all on function public.gestao_access_history(uuid) from public,anon,authenticated;
grant execute on function public.gestao_access_history(uuid) to service_role;
