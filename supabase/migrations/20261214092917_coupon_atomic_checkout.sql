
alter table public.marketing_campaigns add column coupon_enabled boolean not null default false,
 add column redeemed_count integer not null default 0 check(redeemed_count>=0),
 add constraint marketing_coupon_limit check(redeemed_count<=planned_uses),
 add constraint marketing_coupon_enabled_check check(not coupon_enabled or (not archived and coupon_code is not null));
create or replace function public.coupon_quote(p_code text,p_subtotal bigint)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.marketing_campaigns%rowtype; d bigint; today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
 if p_subtotal<200 or p_subtotal>10000000 then return jsonb_build_object('ok',false);end if;
 select * into c from public.marketing_campaigns where coupon_code=p_code;
 if not found or not c.coupon_enabled or c.archived or today<c.starts_on or today>c.ends_on or c.redeemed_count>=c.planned_uses then return jsonb_build_object('ok',false);end if;
 if p_subtotal<c.minimum_cents then return jsonb_build_object('ok',false,'minimum',c.minimum_cents);end if;
 d:=greatest(0,least(case when c.discount_kind='percent' then p_subtotal*c.discount_value/100 else c.discount_value end,c.max_discount_cents,p_subtotal-200));
 if d<=0 then return jsonb_build_object('ok',false);end if;
 return jsonb_build_object('ok',true,'discount',d,'total',p_subtotal-d);
end $$;
revoke all on function public.coupon_quote(text,bigint) from public,anon,authenticated;
grant execute on function public.coupon_quote(text,bigint) to service_role;
create or replace function public.coupon_create_order(p_key text,p_fingerprint text,p_code text,p_customer jsonb,p_shipping jsonb,p_payment jsonb,p_items jsonb,p_notes text,p_expected_subtotal bigint,p_expected_discount bigint)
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
 quote:=public.coupon_quote(p_code,subtotal);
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
revoke all on function public.coupon_create_order(text,text,text,jsonb,jsonb,jsonb,jsonb,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.coupon_create_order(text,text,text,jsonb,jsonb,jsonb,jsonb,text,bigint,bigint) to service_role;
