create function public.commercial_dashboard(p_days integer)
returns jsonb language sql stable security invoker set search_path='' as $$
with bounds as (
 select (now() at time zone 'America/Sao_Paulo')::date as today, greatest(1,least(coalesce(p_days,30),90)) as days
), dates as (
 select today, today-days+1 as start_day, (today-days+1)::timestamp at time zone 'America/Sao_Paulo' as start_at from bounds
), orders as (
 select o.* from public.store_orders o cross join dates d where o.origin='site' and o.created_at>=d.start_at
), paid as (
 select o.* from public.store_orders o cross join dates d where o.origin='site' and o.payment_status='paid' and o.payment_paid_at>=d.start_at
), series as (
 select day::date as day from dates d cross join generate_series(d.start_day::timestamp,d.today::timestamp,interval '1 day') day
)
select jsonb_build_object(
 'days',(select days from bounds),'from',(select start_day from dates),'to',(select today from dates),'generated_at',now(),
 'sales',jsonb_build_object('orders',(select count(*) from orders),'paid_orders',(select count(*) from paid),'paid_cents',(select coalesce(sum(payment_paid_amount),0) from paid),'paid_missing_amount',(select count(*) from paid where payment_paid_amount is null),'coupon_orders',(select count(*) from orders where metadata->>'coupon_code' is not null),'paid_coupon_orders',(select count(*) from paid where metadata->>'coupon_code' is not null)),
 'vip',jsonb_build_object('active',(select count(*) from public.vip_members where status='active'),'pending',(select count(*) from public.vip_members where status='pending'),'new',(select count(*) from public.vip_members v cross join dates d where v.created_at>=d.start_at),'enabled',(select enrollment_enabled from public.vip_settings where id=1),'group_configured',(select group_url is not null from public.vip_settings where id=1),'sources',(select coalesce(jsonb_agg(jsonb_build_object('source',source,'count',n) order by n desc,source),'[]'::jsonb) from (select source,count(*) n from public.vip_members v cross join dates d where v.created_at>=d.start_at group by source) s)),
 'campaigns',jsonb_build_object('drafts',(select count(*) from public.marketing_campaigns where not archived and not coupon_enabled),'active',(select count(*) from public.marketing_campaigns c cross join dates d where c.coupon_enabled and not c.archived and d.today between c.starts_on and c.ends_on and c.redeemed_count<c.planned_uses)),
 'restock',jsonb_build_object('pending',(select count(*) from public.restock_requests where status='pending'),'confirmed',(select count(*) from public.restock_requests where status='confirmed'),'sent',(select count(*) from public.restock_requests r cross join dates d where r.sent_at>=d.start_at)),
 'recovery',jsonb_build_object('pending',(select count(*) from public.cart_recovery where status='pending' and created_at>=now()-interval '7 days'),'eligible',(select count(*) from public.cart_recovery r where public.cart_recovery_eligible(r.id)),'eligible_cents',(select coalesce(sum(subtotal_cents),0) from public.cart_recovery r where public.cart_recovery_eligible(r.id)),'sent',(select count(*) from public.cart_recovery r cross join dates d where r.sent_at>=d.start_at)),
 'series',(select coalesce(jsonb_agg(jsonb_build_object('day',s.day,'orders',(select count(*) from orders o where (o.created_at at time zone 'America/Sao_Paulo')::date=s.day),'paid_cents',(select coalesce(sum(payment_paid_amount),0) from paid o where (o.payment_paid_at at time zone 'America/Sao_Paulo')::date=s.day)) order by s.day),'[]'::jsonb) from series s)
);
$$;
revoke all on function public.commercial_dashboard(integer) from public,anon,authenticated;
grant execute on function public.commercial_dashboard(integer) to service_role;
