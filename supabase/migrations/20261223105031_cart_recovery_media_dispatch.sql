create table public.cart_recovery_dispatches (
 recovery_id uuid not null references public.cart_recovery(id) on delete cascade,
 kind text not null check (kind in ('reminder','test')),
 state text not null check (state in ('authorized','sending','sent','failed','uncertain','blocked')),
 expires_at timestamptz,
 claimed_at timestamptz,
 sent_at timestamptz,
 provider_id text,
 error_code text,
 primary key (recovery_id, kind),
 check (kind <> 'test' or expires_at is not null),
 check (state <> 'sent' or (provider_id is not null and sent_at is not null))
);
alter table public.cart_recovery_dispatches enable row level security;
revoke all on public.cart_recovery_dispatches from public, anon, authenticated;
grant select,insert,update,delete on public.cart_recovery_dispatches to service_role;

create function public.cart_recovery_claim_media(p_id uuid,p_kind text,p_last_activity timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
declare r public.cart_recovery%rowtype; changed uuid;
begin
 select * into r from public.cart_recovery where id=p_id for update;
 if not found or r.last_activity<>p_last_activity or r.created_at<now()-interval '7 days' then return false; end if;
 if p_kind='reminder' then
   if not public.cart_recovery_eligible(p_id) then return false; end if;
   insert into public.cart_recovery_dispatches(recovery_id,kind,state,claimed_at)
   values(p_id,'reminder','sending',now()) on conflict do nothing returning recovery_id into changed;
 elsif p_kind='test' then
   if r.status not in ('pending','confirmed') then return false; end if;
   update public.cart_recovery_dispatches set state='sending',claimed_at=now()
   where recovery_id=p_id and kind='test' and state='authorized' and expires_at>now()
   returning recovery_id into changed;
 else return false;
 end if;
 return changed is not null;
end $$;

create function public.cart_recovery_finish_media(p_id uuid,p_kind text,p_state text,p_provider_id text,p_error_code text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare changed uuid;
begin
 if p_kind not in ('reminder','test') or p_state not in ('sent','failed','uncertain','blocked')
 or (p_state='sent' and (p_provider_id is null or char_length(p_provider_id) not between 1 and 200)) then return false; end if;
 update public.cart_recovery_dispatches
 set state=p_state, provider_id=case when p_state='sent' then p_provider_id else null end,
 sent_at=case when p_state='sent' then now() else null end,error_code=left(p_error_code,80)
 where recovery_id=p_id and kind=p_kind and state='sending' returning recovery_id into changed;
 if changed is null then return false; end if;
 if p_kind='reminder' and p_state='sent' then
 update public.cart_recovery set status=case when status='confirmed' then 'sent' else status end,sent_at=now()
 where id=p_id;
 end if;
 return true;
end $$;

revoke all on function public.cart_recovery_claim_media(uuid,text,timestamptz),public.cart_recovery_finish_media(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.cart_recovery_claim_media(uuid,text,timestamptz),public.cart_recovery_finish_media(uuid,text,text,text,text) to service_role;
