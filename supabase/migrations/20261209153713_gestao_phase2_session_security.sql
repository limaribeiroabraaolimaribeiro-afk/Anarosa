-- Phase 2: server-side session control, no role or MFA changes.
create schema gestao_security_internal;
revoke all on schema gestao_security_internal from public, anon, authenticated;
grant usage on schema gestao_security_internal to service_role;
create table gestao_security_internal.session_activity (
 session_id uuid primary key references auth.sessions(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 first_seen timestamptz not null default now(),
 last_seen timestamptz not null default now()
);
alter table gestao_security_internal.session_activity enable row level security;
revoke all on gestao_security_internal.session_activity from public,anon,authenticated,service_role;
create function gestao_security_internal.check_session_v1(p_user uuid,p_session uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare s auth.sessions%rowtype; activity gestao_security_internal.session_activity%rowtype;
begin
 if current_setting('role',true) is distinct from 'service_role' then
  return jsonb_build_object('ok',false,'reason','forbidden');
 end if;
 if not exists(select 1 from public.store_admins where user_id=p_user and active) then
  return jsonb_build_object('ok',false,'reason','forbidden');
 end if;
 select * into s from auth.sessions where id=p_session and user_id=p_user;
 if not found or (s.not_after is not null and s.not_after<=now()) then
  return jsonb_build_object('ok',false,'reason','revoked');
 end if;
 -- OAuth integrations retain their own configured lifetime; revocation still applies.
 if s.oauth_client_id is not null then return jsonb_build_object('ok',true,'kind','oauth'); end if;
 -- Serialize concurrent requests for the same session.
 perform pg_advisory_xact_lock(hashtextextended(p_session::text,0));
 select * into activity from gestao_security_internal.session_activity where session_id=p_session and user_id=p_user;
 if found then
  if activity.first_seen<=now()-interval '8 hours' then return jsonb_build_object('ok',false,'reason','max_age'); end if;
  if activity.last_seen<=now()-interval '30 minutes' then return jsonb_build_object('ok',false,'reason','idle'); end if;
  update gestao_security_internal.session_activity set last_seen=now()
   where session_id=p_session and last_seen<now()-interval '30 seconds';
 else
  -- Existing sessions get a transition window, not an immediate forced logout.
  insert into gestao_security_internal.session_activity(session_id,user_id) values(p_session,p_user);
 end if;
 return jsonb_build_object('ok',true,'kind','browser');
end;
$$;
revoke all on function gestao_security_internal.check_session_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function gestao_security_internal.check_session_v1(uuid,uuid) to service_role;
create function public.gestao_session_check_v1(p_user uuid,p_session uuid)
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select gestao_security_internal.check_session_v1(p_user,p_session); $$;
revoke all on function public.gestao_session_check_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.gestao_session_check_v1(uuid,uuid) to service_role;