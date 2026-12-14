create table public.restock_requests (
 id uuid primary key default gen_random_uuid(),
 product_slug text not null check(product_slug ~ '^[a-z0-9-]{1,140}$'),
 variant_key text not null default '' check(char_length(variant_key)<=80),
 product_name text not null check(char_length(product_name) between 1 and 240),
 option_name text not null default '' check(char_length(option_name)<=240),
 customer_name text not null check(char_length(customer_name) between 2 and 100),
 phone text not null check(phone ~ '^55[1-9][0-9][0-9]{8,9}$'),
 status text not null default 'pending' check(status in ('pending','confirmed','sent','cancelled')),
 consent_version text not null default 'restock-v1',
 created_at timestamptz not null default now(),
 confirmed_at timestamptz,
 sent_at timestamptz,
 cancelled_at timestamptz,
 check(status not in ('confirmed','sent') or confirmed_at is not null),
 check(status<>'sent' or sent_at is not null)
);
create unique index restock_open_unique on public.restock_requests(product_slug,variant_key,phone) where status in ('pending','confirmed');
create index restock_status_recent on public.restock_requests(status,created_at desc);
alter table public.restock_requests enable row level security;
revoke all on public.restock_requests from public,anon,authenticated;
grant select,insert,update on public.restock_requests to service_role;
create function public.restock_request(p_slug text,p_variant text,p_product text,p_option text,p_name text,p_phone text)
returns text language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(870294532);
 if exists(select 1 from public.restock_requests where product_slug=p_slug and variant_key=p_variant and phone=p_phone and status in ('pending','confirmed')) then return 'received';end if;
 if (select count(*) from public.restock_requests where created_at>now()-interval '1 hour')>=100 or (select count(*) from public.restock_requests where phone=p_phone and created_at>now()-interval '1 day')>=10 then return 'busy';end if;
 insert into public.restock_requests(product_slug,variant_key,product_name,option_name,customer_name,phone) values(p_slug,p_variant,p_product,p_option,p_name,p_phone);
 return 'received';
end $$;
revoke all on function public.restock_request(text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.restock_request(text,text,text,text,text,text) to service_role;
