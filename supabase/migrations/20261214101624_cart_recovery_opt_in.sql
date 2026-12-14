
create table public.cart_recovery (
 id uuid primary key default gen_random_uuid(),
 session_key uuid not null unique,
 customer_name text not null check(char_length(customer_name) between 2 and 100),
 phone text not null check(phone ~ '^55[1-9][0-9][0-9]{8,9}$'),
 items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items) between 1 and 50),
 subtotal_cents bigint not null check(subtotal_cents between 0 and 10000000),
 consent_version text not null default 'cart-v1',
 status text not null default 'pending' check(status in ('pending','confirmed','sent','closed','cancelled')),
 created_at timestamptz not null default now(),
 last_activity timestamptz not null default now(),
 confirmed_at timestamptz,
 sent_at timestamptz,
 check(status not in ('confirmed','sent') or confirmed_at is not null),
 check(status<>'sent' or sent_at is not null)
);
alter table public.cart_recovery enable row level security;
revoke all on public.cart_recovery from public,anon,authenticated;
grant select,insert,update,delete on public.cart_recovery to service_role;
create index cart_recovery_status_activity on public.cart_recovery(status,last_activity);
create index cart_recovery_phone on public.cart_recovery(phone);
create function public.cart_recovery_save(p_key uuid,p_name text,p_phone text,p_items jsonb,p_subtotal bigint)
returns text language plpgsql security invoker set search_path='' as $$
declare r public.cart_recovery%rowtype;
begin
 perform pg_catalog.pg_advisory_xact_lock(870294533);
 select * into r from public.cart_recovery where session_key=p_key;
 if found then
  if r.phone<>p_phone or r.status not in ('pending','confirmed') or r.created_at<now()-interval '7 days' then return 'closed';end if;
  update public.cart_recovery set customer_name=p_name,items=p_items,subtotal_cents=p_subtotal,last_activity=now() where id=r.id;
  return 'received';
 end if;
 if (select count(*) from public.cart_recovery where created_at>now()-interval '1 hour')>=100 or (select count(*) from public.cart_recovery where phone=p_phone and created_at>now()-interval '1 day')>=3 then return 'busy';end if;
 -- Never create parallel reminders for the same number within the active window.
 if exists(select 1 from public.cart_recovery where phone=p_phone and status in ('pending','confirmed','sent') and created_at>=now()-interval '7 days') then return 'closed';end if;
 insert into public.cart_recovery(session_key,customer_name,phone,items,subtotal_cents) values(p_key,p_name,p_phone,p_items,p_subtotal);
 return 'received';
end $$;
create function public.cart_recovery_eligible(p_id uuid)
returns boolean language sql security invoker set search_path='' as $$
 select exists(select 1 from public.cart_recovery r where r.id=p_id and r.status='confirmed' and r.last_activity<=now()-interval '2 hours' and r.created_at>=now()-interval '7 days'
 and not exists(select 1 from public.store_orders o where o.created_at>=r.created_at and o.origin='site' and
 (case when length(regexp_replace(coalesce(o.customer_data->>'phone',''),'[^0-9]','','g')) in (10,11) then '55' else '' end)||regexp_replace(coalesce(o.customer_data->>'phone',''),'[^0-9]','','g')=r.phone));
$$;
revoke all on function public.cart_recovery_save(uuid,text,text,jsonb,bigint),public.cart_recovery_eligible(uuid) from public,anon,authenticated;
grant execute on function public.cart_recovery_save(uuid,text,text,jsonb,bigint),public.cart_recovery_eligible(uuid) to service_role;
