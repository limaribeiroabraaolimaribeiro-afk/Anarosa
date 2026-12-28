-- Scope is opt-in; existing campaigns remain general.
alter table public.marketing_campaigns
 add column vip_only boolean not null default false,
 add column eligible_product_ids text[] not null default '{}',
 add column eligible_variant_ids text[] not null default '{}',
 add constraint marketing_scope_size check(cardinality(eligible_product_ids)+cardinality(eligible_variant_ids)<=100);
-- A private bearer credential is issued only to an active confirmed member by an authorized owner.
create table public.vip_coupon_credentials (
 member_id uuid primary key references public.vip_members(id) on delete cascade,
 token_hash text not null unique check(token_hash ~ '^[0-9a-f]{64}$'),
 issued_by uuid not null,
 issued_at timestamptz not null default now(),
 expires_at timestamptz not null
);
alter table public.vip_coupon_credentials enable row level security;
revoke all on public.vip_coupon_credentials from public,anon,authenticated;
grant select,insert,update,delete on public.vip_coupon_credentials to service_role;
create function public.vip_coupon_issue(p_member uuid,p_issuer uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare token text;
begin
 if not exists(select 1 from public.vip_members where id=p_member and status='active' and confirmed_at is not null for update) then return null; end if;
 token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into public.vip_coupon_credentials(member_id,token_hash,issued_by,expires_at)
 values(p_member,encode(extensions.digest(token,'sha256'),'hex'),p_issuer,now()+interval '7 days')
 on conflict(member_id) do update set token_hash=excluded.token_hash,issued_by=excluded.issued_by,issued_at=now(),expires_at=excluded.expires_at;
 return token;
end $$;
revoke all on function public.vip_coupon_issue(uuid,uuid) from public,anon,authenticated;
grant execute on function public.vip_coupon_issue(uuid,uuid) to service_role;
create function public.coupon_quote_scoped(p_code text,p_items jsonb,p_phone text,p_vip_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.marketing_campaigns%rowtype; d bigint; subtotal bigint; eligible bigint; v_phone text;
 today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
 if pg_catalog.jsonb_typeof(p_items)<>'array' or pg_catalog.jsonb_array_length(p_items) not between 1 and 50 then return jsonb_build_object('ok',false);end if;
 if exists(select 1 from pg_catalog.jsonb_array_elements(p_items) x where coalesce((x->>'quantity')::numeric,0) not between 1 and 20 or (x->>'quantity')::numeric<>trunc((x->>'quantity')::numeric) or coalesce((x->>'unitPrice')::numeric,-1)<0 or (x->>'unitPrice')::numeric<>round((x->>'unitPrice')::numeric,2) or coalesce(x->>'blingProductId','')='') then return jsonb_build_object('ok',false);end if;
 select * into c from public.marketing_campaigns where coupon_code=p_code;
 if not found or not c.coupon_enabled or c.archived or today<c.starts_on or today>c.ends_on or c.redeemed_count>=c.planned_uses then return jsonb_build_object('ok',false);end if;
 if c.vip_only then
  v_phone:=regexp_replace(coalesce(p_phone,''),'[^0-9]','','g');
  if length(v_phone) between 10 and 11 then v_phone:='55'||v_phone;end if;
  if p_vip_token is null or p_vip_token !~ '^[0-9a-f]{64}$' or not exists(
    select 1 from public.vip_members m join public.vip_coupon_credentials t on t.member_id=m.id
    where m.status='active' and m.confirmed_at is not null and m.phone=v_phone and t.expires_at>now()
    and t.token_hash=encode(extensions.digest(p_vip_token,'sha256'),'hex') for share of m,t
  ) then return jsonb_build_object('ok',false,'vip_required',true);end if;
 end if;
 select round(sum((x->>'quantity')::numeric*(x->>'unitPrice')::numeric)*100)::bigint,
 round(coalesce(sum((x->>'quantity')::numeric*(x->>'unitPrice')::numeric) filter(where
 (cardinality(c.eligible_product_ids)+cardinality(c.eligible_variant_ids)=0)
 or x->>'blingProductId'=any(c.eligible_product_ids) or x->>'variantBlingId'=any(c.eligible_variant_ids)),0)*100)::bigint
 into subtotal,eligible from pg_catalog.jsonb_array_elements(p_items) x;
 if subtotal not between 200 and 10000000 or eligible=0 then return jsonb_build_object('ok',false);end if;
 if eligible<c.minimum_cents then return jsonb_build_object('ok',false,'minimum',c.minimum_cents);end if;
 d:=greatest(0,least(case when c.discount_kind='percent' then eligible*c.discount_value/100 else c.discount_value end,c.max_discount_cents,eligible,subtotal-200));
 if d<=0 then return jsonb_build_object('ok',false);end if;
 return jsonb_build_object('ok',true,'discount',d,'total',subtotal-d,'eligible',eligible,'subtotal',subtotal);
end $$;
revoke all on function public.coupon_quote_scoped(text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.coupon_quote_scoped(text,jsonb,text,text) to service_role;
create or replace function public.coupon_quote(p_code text,p_subtotal bigint)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.marketing_campaigns%rowtype; d bigint; today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
 if p_subtotal<200 or p_subtotal>10000000 then return jsonb_build_object('ok',false);end if;
 select * into c from public.marketing_campaigns where coupon_code=p_code;
 if not found or c.vip_only or cardinality(c.eligible_product_ids)+cardinality(c.eligible_variant_ids)>0 or not c.coupon_enabled or c.archived or today<c.starts_on or today>c.ends_on or c.redeemed_count>=c.planned_uses then return jsonb_build_object('ok',false);end if;
 if p_subtotal<c.minimum_cents then return jsonb_build_object('ok',false,'minimum',c.minimum_cents);end if;
 d:=greatest(0,least(case when c.discount_kind='percent' then p_subtotal*c.discount_value/100 else c.discount_value end,c.max_discount_cents,p_subtotal-200));
 if d<=0 then return jsonb_build_object('ok',false);end if;
 return jsonb_build_object('ok',true,'discount',d,'total',p_subtotal-d);
end $$;
revoke all on function public.coupon_quote(text,bigint) from public,anon,authenticated;
grant execute on function public.coupon_quote(text,bigint) to service_role;
create or replace function public.coupon_create_order_scoped(p_key text,p_fingerprint text,p_code text,p_customer jsonb,p_shipping jsonb,p_payment jsonb,p_items jsonb,p_notes text,p_expected_subtotal bigint,p_expected_discount bigint,p_vip_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.marketing_campaigns%rowtype; existing public.store_orders%rowtype; inserted public.store_orders%rowtype; quote jsonb; subtotal bigint; discount bigint; item jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_key,0));
 select * into existing from public.store_orders where idempotency_key=p_key;
 if found then
  if existing.metadata->>'coupon_fingerprint' is distinct from p_fingerprint or existing.metadata->>'coupon_code' is distinct from p_code then return jsonb_build_object('ok',false,'reason','conflict');end if;
  return jsonb_build_object('ok',true,'duplicate',true,'orderId',existing.id,'publicToken',existing.public_token,'status',existing.status,'total',existing.total,'discount',existing.discount);
 end if;
 if pg_catalog.jsonb_typeof(p_items)<>'array' or pg_catalog.jsonb_array_length(p_items) not between 1 and 50 or p_payment->>'method' not in ('infinitepay','whatsapp') or coalesce((p_shipping->>'cost')::numeric,0)<>0 then return jsonb_build_object('ok',false,'reason','invalid');end if;
 if exists(select 1 from pg_catalog.jsonb_array_elements(p_items) x where coalesce((x->>'quantity')::numeric,0) not between 1 and 20 or (x->>'quantity')::numeric<>trunc((x->>'quantity')::numeric) or coalesce((x->>'unitPrice')::numeric,-1)<0 or (x->>'unitPrice')::numeric<>round((x->>'unitPrice')::numeric,2) or coalesce(x->>'name','')='' or coalesce(x->>'blingProductId','')='') then return jsonb_build_object('ok',false,'reason','invalid');end if;
 select round(sum((x->>'quantity')::numeric*(x->>'unitPrice')::numeric)*100)::bigint into subtotal from pg_catalog.jsonb_array_elements(p_items) x;
 select * into c from public.marketing_campaigns where coupon_code=p_code for update;
 if not found then return jsonb_build_object('ok',false,'reason','unavailable');end if;
 quote:=public.coupon_quote_scoped(p_code,p_items,p_customer->>'phone',p_vip_token);
 if not coalesce((quote->>'ok')::boolean,false) then return jsonb_build_object('ok',false,'reason','unavailable');end if;
 discount:=(quote->>'discount')::bigint;
 if subtotal is distinct from p_expected_subtotal or discount is distinct from p_expected_discount then return jsonb_build_object('ok',false,'reason','changed');end if;
 insert into public.store_orders(idempotency_key,status,customer_data,shipping_data,payment_data,subtotal,discount,shipping,total,bling_sync_status,metadata)
 values(p_key,'pending',p_customer,p_shipping,p_payment,subtotal/100.0,discount/100.0,0,(subtotal-discount)/100.0,'disabled',jsonb_build_object('notes',p_notes,'source','storefront-checkout','coupon_code',p_code,'coupon_campaign_id',c.id,'coupon_fingerprint',p_fingerprint)) returning * into inserted;
 for item in select value from pg_catalog.jsonb_array_elements(p_items) loop
 insert into public.store_order_items(order_id,bling_product_id,sku,name,quantity,unit_price,total,metadata)
 values(inserted.id,coalesce(nullif(item->>'variantBlingId',''),item->>'blingProductId'),item->>'sku',item->>'name',(item->>'quantity')::numeric,(item->>'unitPrice')::numeric,(item->>'quantity')::numeric*(item->>'unitPrice')::numeric,jsonb_build_object('parentBlingId',case when item->>'variantBlingId' is not null then item->>'blingProductId' else null end));
 end loop;
 update public.marketing_campaigns set redeemed_count=redeemed_count+1 where id=c.id;
 return jsonb_build_object('ok',true,'duplicate',false,'orderId',inserted.id,'publicToken',inserted.public_token,'status',inserted.status,'total',inserted.total,'discount',inserted.discount);
end $$;
revoke all on function public.coupon_create_order_scoped(text,text,text,jsonb,jsonb,jsonb,jsonb,text,bigint,bigint,text) from public,anon,authenticated;
grant execute on function public.coupon_create_order_scoped(text,text,text,jsonb,jsonb,jsonb,jsonb,text,bigint,bigint,text) to service_role;
