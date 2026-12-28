-- Private follow-up for the already authorized VIP0101 roster; never issue keys or send from SQL.
create table public.vip_campaign_media_dispatch (
 campaign_id uuid not null references public.marketing_campaigns(id),
 member_id uuid not null references public.vip_members(id),
 media_sha256 text not null check(media_sha256 ~ '^[a-f0-9]{64}$'),
 requested_by uuid not null,
 state text not null check(state in ('sending','sent','failed','uncertain','skipped')),
 created_at timestamptz not null default now(),
 finished_at timestamptz, provider_id text, error_code text,
 primary key(campaign_id,member_id)
);
alter table public.vip_campaign_media_dispatch enable row level security;
revoke all on public.vip_campaign_media_dispatch from public,anon,authenticated;
grant select,insert,update on public.vip_campaign_media_dispatch to service_role;

-- The approved audience is the original 17 accepted private key messages on 28 December.
-- Include withdrawn/ineligible rows in the roster but never contact them.
create function public.vip_campaign_media_candidates() returns table(campaign_id uuid,member_id uuid,phone text,display_name text,eligible boolean,state text)
language sql stable security invoker set search_path='' as $$
 select c.id,d.member_id,m.phone,m.name,
 coalesce(m.status='active' and m.confirmed_at is not null and m.confirmed_at<=d.finished_at and m.consent_version='vip-v1'
 and m.phone ~ '^55[1-9][0-9][0-9]{8,9}$' and k.issued_at<=d.finished_at
 and k.expires_at>='2027-01-02 02:59:59+00'::timestamptz
 and c.vip_only and c.coupon_enabled and not c.archived
 and c.discount_kind='percent' and c.discount_value=10 and c.minimum_cents=9990 and c.max_discount_cents=8991
 and c.eligible_product_ids=array['16754273746']::text[] and cardinality(c.eligible_variant_ids)=0
 and c.starts_on='2027-01-01'::date and c.ends_on='2027-01-01'::date and c.planned_uses=9 and c.redeemed_count<c.planned_uses
 and (now() at time zone 'America/Sao_Paulo')::date between '2026-12-28'::date and '2027-01-01'::date
 and exists(select 1 from public.vip_settings where id=1 and enrollment_enabled)
 and exists(select 1 from public.vip_whatsapp_config where id=1 and enabled),false),
 coalesce(v.state,'pending')
 from public.marketing_campaigns c join public.vip_coupon_dispatch d on d.campaign_id=c.id
 join public.vip_members m on m.id=d.member_id
 left join public.vip_coupon_credentials k on k.member_id=m.id
 left join public.vip_campaign_media_dispatch v on v.campaign_id=c.id and v.member_id=d.member_id
 where c.coupon_code='VIP0101' and d.state='sent' and d.provider_id is not null
 and d.finished_at between '2026-12-28 18:01:00+00'::timestamptz and '2026-12-28 18:04:00+00'::timestamptz;
$$;

create function public.vip_campaign_media_plan() returns jsonb
language sql stable security invoker set search_path='' as $$
 select case when count(*)=17 and count(distinct phone)=17 and count(distinct campaign_id)=1
 then jsonb_build_object('ok',true,'items',jsonb_agg(jsonb_build_object('id',member_id,'eligible',eligible,'state',state) order by member_id))
 else jsonb_build_object('ok',false,'reason','roster_changed') end
 from public.vip_campaign_media_candidates();
$$;

create function public.vip_campaign_media_claim(p_member uuid,p_sha text,p_actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare j record; existing text; inserted uuid;
begin
 if p_sha <> '07cd3c6595244b92d03fee18f6d6ebaed64a62c6f69850e7cf1489b9e3f372d8' then return jsonb_build_object('state','invalid_media'); end if;
 if (public.vip_campaign_media_plan()->>'ok')::boolean is distinct from true then return jsonb_build_object('state','roster_changed');end if;
 perform 1 from public.vip_members where id=p_member for update;
 select * into j from public.vip_campaign_media_candidates() where member_id=p_member;
 if not found then return jsonb_build_object('state','not_approved');end if;
 if j.state<>'pending' then return jsonb_build_object('state',j.state,'duplicate',true);end if;
 if not j.eligible then return jsonb_build_object('state','ineligible');end if;
 insert into public.vip_campaign_media_dispatch(campaign_id,member_id,media_sha256,requested_by,state)
 values(j.campaign_id,p_member,p_sha,p_actor,'sending') on conflict do nothing returning member_id into inserted;
 if inserted is null then
 select state into existing from public.vip_campaign_media_dispatch where campaign_id=j.campaign_id and member_id=p_member;
 return jsonb_build_object('state',coalesce(existing,'review'),'duplicate',true);end if;
 return jsonb_build_object('state','sending','campaign_id',j.campaign_id,'phone',j.phone,'name',j.display_name);
end $$;

create function public.vip_campaign_media_ready(p_campaign uuid,p_member uuid,p_phone text,p_sha text) returns boolean
language sql stable security invoker set search_path='' as $$
 select (public.vip_campaign_media_plan()->>'ok')::boolean is true and exists(
 select 1 from public.vip_campaign_media_candidates() x join public.vip_campaign_media_dispatch d using(campaign_id,member_id)
 where x.campaign_id=p_campaign and x.member_id=p_member and x.phone=p_phone and x.eligible and d.state='sending' and d.media_sha256=p_sha);
$$;
revoke all on function public.vip_campaign_media_candidates(),public.vip_campaign_media_plan(),public.vip_campaign_media_claim(uuid,text,uuid),public.vip_campaign_media_ready(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.vip_campaign_media_candidates(),public.vip_campaign_media_plan(),public.vip_campaign_media_claim(uuid,text,uuid),public.vip_campaign_media_ready(uuid,uuid,text,text) to service_role;
