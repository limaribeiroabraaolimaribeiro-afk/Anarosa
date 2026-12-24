begin;
do $$
declare k uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); t1 uuid:=gen_random_uuid(); t2 uuid:=gen_random_uuid(); t3 uuid:=gen_random_uuid(); r text:='sku:__test_create_'||gen_random_uuid()::text; s jsonb;
begin
  s:=public.gestao_claim_create_v2(k,r,a,'payload1',t1); if s->>'state' <> 'claimed' then raise exception 'claim'; end if;
  s:=public.gestao_claim_create_v2(k2,r,a,'payload2',t2); if s->>'state' <> 'processing' then raise exception 'duplicate lock'; end if;
  s:=public.gestao_claim_create_v2(k,r,a,'changed',t2); if s->>'state' <> 'key_conflict' then raise exception 'fingerprint'; end if;
  update public.gestao_admin_operations set updated_at=clock_timestamp()-interval '11 minutes' where operation_key=k;
  s:=public.gestao_claim_create_v2(k,r,a,'payload1',t2); if s->>'state' <> 'claimed' then raise exception 'expired pre-submit'; end if;
  if public.gestao_mark_create_v2(k,t1) then raise exception 'stale marker'; end if;
  if public.gestao_finish_create_v2(k,t1,'failed','{}') then raise exception 'stale finish'; end if;
  if not public.gestao_mark_create_v2(k,t2) then raise exception 'valid marker'; end if;
  update public.gestao_admin_operations set updated_at=clock_timestamp()-interval '11 minutes' where operation_key=k;
  s:=public.gestao_claim_create_v2(k2,r,a,'payload2',t3); if s->>'state' <> 'review' then raise exception 'uncertain submission unlocked'; end if;
  if not public.gestao_finish_create_v2(k,t2,'completed','{"ok":true,"blingId":"synthetic"}') then raise exception 'valid finish'; end if;
  s:=public.gestao_claim_create_v2(k,r,a,'payload1',t3); if s->>'state' <> 'completed' or s->'result'->>'blingId' <> 'synthetic' then raise exception 'replay'; end if;
  s:=public.gestao_claim_create_v2(k2,r,a,'payload2',t3); if s->>'state' <> 'claimed' then raise exception 'new claim'; end if;
  if not public.gestao_finish_create_v2(k2,t3,'failed','{}') then raise exception 'failed finish'; end if;
  s:=public.gestao_claim_create_v2(k2,r,a,'payload2',t1); if s->>'state' <> 'claimed' then raise exception 'failed retry'; end if;
end $$;
rollback;