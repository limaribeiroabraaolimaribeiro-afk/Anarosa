-- Dispatch ledger: one attempted send per member/campaign. Never stores plaintext.
create table public.vip_coupon_dispatch (
 campaign_id uuid not null references public.marketing_campaigns(id),
 member_id uuid not null references public.vip_members(id),
 requested_by uuid not null,
 state text not null check(state in ('sending','sent','failed','uncertain','skipped')),
 created_at timestamptz not null default now(),
 finished_at timestamptz,
 provider_id text,
 error_code text,
 primary key(campaign_id,member_id)
);
alter table public.vip_coupon_dispatch enable row level security;
revoke all on public.vip_coupon_dispatch from public,anon,authenticated;
grant select,insert,update on public.vip_coupon_dispatch to service_role;
create function public.vip_coupon_dispatch_claim(p_campaign uuid,p_member uuid,p_actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.marketing_campaigns%rowtype; m public.vip_members%rowtype;
 existing text; token text; today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
 select * into c from public.marketing_campaigns where id=p_campaign for share;
 if not found or not c.vip_only or not c.coupon_enabled or c.archived or c.coupon_code is null or today>c.ends_on or c.starts_on>today+6 or c.redeemed_count>=c.planned_uses then return jsonb_build_object('state','unavailable');end if;
 select * into m from public.vip_members where id=p_member for update;
 if not found or m.status<>'active' or m.confirmed_at is null or m.consent_version<>'vip-v1' or m.phone !~ '^55[1-9][0-9][0-9]{8,9}$' then return jsonb_build_object('state','ineligible');end if;
 if not exists(select 1 from public.vip_settings where id=1 and enrollment_enabled) or not exists(select 1 from public.vip_whatsapp_config where id=1 and enabled) then return jsonb_build_object('state','paused');end if;
 select state into existing from public.vip_coupon_dispatch where campaign_id=p_campaign and member_id=p_member;
 if found then return jsonb_build_object('state',existing,'duplicate',true);end if;
 -- Never rotate another valid credential just to send a second promotion.
 if exists(select 1 from public.vip_coupon_credentials where member_id=p_member and expires_at>now()) then return jsonb_build_object('state','existing_key');end if;
 if exists(select 1 from public.vip_coupon_dispatch where member_id=p_member and state='sending') then return jsonb_build_object('state','review');end if;
 token:=public.vip_coupon_issue(p_member,p_actor);
 if token is null then return jsonb_build_object('state','ineligible');end if;
 insert into public.vip_coupon_dispatch(campaign_id,member_id,requested_by,state) values(p_campaign,p_member,p_actor,'sending');
 return jsonb_build_object('state','sending','token',token,'phone',m.phone,'name',m.name,'code',c.coupon_code,'title',c.title,
 'starts',c.starts_on,'ends',c.ends_on,'kind',c.discount_kind,'value',c.discount_value,'minimum',c.minimum_cents,'maximum',c.max_discount_cents,'uses',c.planned_uses,'product_ids',c.eligible_product_ids,'variant_ids',c.eligible_variant_ids,
 'revision',c.updated_at,'expires', ((now()+interval '7 days') at time zone 'America/Sao_Paulo')::date);
end $$;
-- Guard manual rotation against in-flight delivery (including interrupted attempts).
create or replace function public.vip_coupon_issue(p_member uuid,p_issuer uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare token text;
begin
 if not exists(select 1 from public.vip_members where id=p_member and status='active' and confirmed_at is not null for update) then return null;end if;
 if exists(select 1 from public.vip_coupon_dispatch where member_id=p_member and state='sending') then return null;end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into public.vip_coupon_credentials(member_id,token_hash,issued_by,expires_at)
 values(p_member,encode(extensions.digest(token,'sha256'),'hex'),p_issuer,now()+interval '7 days')
 on conflict(member_id) do update set token_hash=excluded.token_hash,issued_by=excluded.issued_by,issued_at=now(),expires_at=excluded.expires_at;
 return token;
end $$;
create function public.vip_coupon_dispatch_ready(p_campaign uuid,p_member uuid,p_hash text,p_phone text,p_revision timestamptz) returns boolean
language sql security invoker set search_path='' as $$
 select exists(select 1 from public.vip_coupon_dispatch d
 join public.marketing_campaigns c on c.id=d.campaign_id
 join public.vip_members m on m.id=d.member_id
 join public.vip_coupon_credentials k on k.member_id=m.id
 where d.campaign_id=p_campaign and d.member_id=p_member and d.state='sending'
 and m.status='active' and m.confirmed_at is not null and m.consent_version='vip-v1' and m.phone=p_phone
 and k.token_hash=p_hash and k.expires_at>now()
 and c.updated_at=p_revision and c.vip_only and c.coupon_enabled and not c.archived and c.ends_on >= (now() at time zone 'America/Sao_Paulo')::date
 and c.redeemed_count<c.planned_uses)
 and exists(select 1 from public.vip_settings where id=1 and enrollment_enabled)
 and exists(select 1 from public.vip_whatsapp_config where id=1 and enabled);
$$;
revoke all on function public.vip_coupon_dispatch_claim(uuid,uuid,uuid),public.vip_coupon_dispatch_ready(uuid,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.vip_coupon_dispatch_claim(uuid,uuid,uuid),public.vip_coupon_dispatch_ready(uuid,uuid,text,text,timestamptz) to service_role;
