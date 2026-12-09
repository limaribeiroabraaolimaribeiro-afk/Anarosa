-- Apply with the Supabase migration tool before deploying the new functions.
-- Existing access stays unchanged until explicit role assignment and rollout.
alter table public.store_admins add column if not exists access_role text;
update public.store_admins set access_role='legacy_admin' where access_role is null;
alter table public.store_admins alter column access_role set default 'unassigned';
alter table public.store_admins alter column access_role set not null;
alter table public.store_admins add constraint store_admins_access_role_check check (access_role in ('legacy_admin','owner','manager','employee','unassigned'));
alter table public.store_admins add column if not exists security_enforced boolean not null default false;
alter table public.store_admins add column if not exists mfa_required boolean not null default false;
create table public.gestao_security_sessions (
 session_id uuid primary key references auth.sessions(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 first_seen timestamptz not null default now(),
 last_seen timestamptz not null default now()
);
alter table public.gestao_security_sessions enable row level security;
revoke all on public.gestao_security_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.gestao_security_sessions to service_role;
create schema gestao_security_internal;
revoke all on schema gestao_security_internal from public,anon,authenticated;
grant usage on schema gestao_security_internal to service_role;
create function gestao_security_internal.check_session(p_user uuid,p_session uuid,p_aal text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $
declare a public.store_admins%rowtype; s auth.sessions%rowtype; last_activity timestamptz; factors int;
begin
 if current_setting('role',true) is distinct from 'service_role' then
  return jsonb_build_object('ok',false,'reason','forbidden');
 end if;
 select * into a from public.store_admins where user_id=p_user and active;
 if not found then return jsonb_build_object('ok',false,'reason','forbidden'); end if;
 select * into s from auth.sessions where id=p_session and user_id=p_user;
 if not found or (s.not_after is not null and s.not_after<=now()) then
  return jsonb_build_object('ok',false,'reason','invalid_session');
 end if;
 select count(*) into factors from auth.mfa_factors where user_id=p_user and status='verified';
 if (a.mfa_required or factors>0) and p_aal is distinct from 'aal2' then
  return jsonb_build_object('ok',false,'reason','mfa_required');
 end if;
 if a.security_enforced then
  if s.created_at<=now()-interval '8 hours' then return jsonb_build_object('ok',false,'reason','invalid_session'); end if;
  select last_seen into last_activity from public.gestao_security_sessions where session_id=p_session and user_id=p_user;
  if coalesce(last_activity,s.created_at)<=now()-interval '30 minutes' then
   return jsonb_build_object('ok',false,'reason','invalid_session');
  end if;
 end if;
 insert into public.gestao_security_sessions(session_id,user_id) values(p_session,p_user)
 on conflict(session_id) do update set last_seen=now()
 where gestao_security_sessions.last_seen<now()-interval '30 seconds';
 return jsonb_build_object('ok',true,'role',a.access_role,'mfaRequired',a.mfa_required,'mfaVerified',factors>0,'sessionLimits',a.security_enforced);
end;
$$;
revoke all on function gestao_security_internal.check_session(uuid,uuid,text) from public,anon,authenticated;
grant execute on function gestao_security_internal.check_session(uuid,uuid,text) to service_role;
create function public.gestao_security_check(p_user uuid,p_session uuid,p_aal text)
returns jsonb language sql security invoker set search_path=pg_catalog
as $ select gestao_security_internal.check_session(p_user,p_session,p_aal); $;
revoke all on function public.gestao_security_check(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.gestao_security_check(uuid,uuid,text) to service_role;
-- No direct SELECT grants on auth.sessions or auth.mfa_factors. The private
-- definer is narrowly scoped to a service-role request and returns no secrets.
