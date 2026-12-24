-- Scoped to product creation. Legacy operations cannot be automatically reclaimed.
alter table public.gestao_admin_operations add column if not exists create_attempt_id uuid;

create or replace function public.gestao_claim_create_v2(p_key uuid,p_resource text,p_actor uuid,p_fingerprint text,p_attempt uuid)
returns jsonb language plpgsql set search_path to 'pg_catalog','public','pg_temp' as $$
declare v public.gestao_admin_operations; blocker public.gestao_admin_operations;
begin
  if p_resource not like 'sku:%' or p_attempt is null or p_actor is null then raise exception 'invalid_create_claim'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gestao:' || p_resource,0));
  select * into v from public.gestao_admin_operations where operation_key=p_key for update;
  if found then
    if v.actor_id is distinct from p_actor or v.resource <> p_resource or v.fingerprint <> p_fingerprint then
      return jsonb_build_object('state','key_conflict');
    end if;
    if v.status='completed' then return jsonb_build_object('state','completed','result',v.result); end if;
  end if;
  select * into blocker from public.gestao_admin_operations
    where resource=p_resource and status in ('processing','review') for update;
  if found then
    if blocker.status='processing' and blocker.submitted_at is null and blocker.create_attempt_id is not null
       and blocker.updated_at < clock_timestamp()-interval '10 minutes' then
      update public.gestao_admin_operations set status='failed',result='{"errorCode":"pre_submission_expired"}',updated_at=clock_timestamp()
        where operation_key=blocker.operation_key;
    else
      return jsonb_build_object('state',case when blocker.status='review' or blocker.submitted_at is not null then 'review' else 'processing' end);
    end if;
  end if;
  if v.operation_key is not null then
    update public.gestao_admin_operations set status='processing',submitted_at=null,result=null,
      updated_at=clock_timestamp(),create_attempt_id=p_attempt where operation_key=p_key and status='failed';
    if not found then raise exception 'create_claim_lost'; end if;
  else
    insert into public.gestao_admin_operations(operation_key,resource,actor_id,fingerprint,status,create_attempt_id)
      values(p_key,p_resource,p_actor,p_fingerprint,'processing',p_attempt);
  end if;
  return '{"state":"claimed"}'::jsonb;
end $$;

create or replace function public.gestao_mark_create_v2(p_key uuid,p_attempt uuid)
returns boolean language plpgsql set search_path to 'pg_catalog','public','pg_temp' as $$
begin
  update public.gestao_admin_operations set submitted_at=clock_timestamp(),updated_at=clock_timestamp()
   where operation_key=p_key and create_attempt_id=p_attempt and resource like 'sku:%'
     and status='processing' and submitted_at is null;
  return found;
end $$;

create or replace function public.gestao_finish_create_v2(p_key uuid,p_attempt uuid,p_status text,p_result jsonb)
returns boolean language plpgsql set search_path to 'pg_catalog','public','pg_temp' as $$
begin
  if p_status not in ('completed','failed','review') then raise exception 'invalid_operation_status'; end if;
  update public.gestao_admin_operations set status=p_status,result=p_result,updated_at=clock_timestamp()
   where operation_key=p_key and create_attempt_id=p_attempt and resource like 'sku:%' and status='processing';
  return found;
end $$;

revoke all on function public.gestao_claim_create_v2(uuid,text,uuid,text,uuid) from public,anon,authenticated;
revoke all on function public.gestao_mark_create_v2(uuid,uuid) from public,anon,authenticated;
revoke all on function public.gestao_finish_create_v2(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.gestao_claim_create_v2(uuid,text,uuid,text,uuid) to service_role;
grant execute on function public.gestao_mark_create_v2(uuid,uuid) to service_role;
grant execute on function public.gestao_finish_create_v2(uuid,uuid,text,jsonb) to service_role;
