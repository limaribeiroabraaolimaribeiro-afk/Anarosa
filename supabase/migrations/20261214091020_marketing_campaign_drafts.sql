create table public.marketing_campaigns (
id uuid primary key default gen_random_uuid(),
title text not null check(char_length(title) between 2 and 100),
message text not null default '' check(char_length(message)<=2000),
channel text not null check(channel in ('instagram','whatsapp','site','balcao')),
starts_on date not null,
ends_on date not null check(ends_on>=starts_on),
coupon_code text unique check(coupon_code is null or coupon_code ~ '^[A-Z0-9_-]{3,24}$'),
discount_kind text not null default 'none' check(discount_kind in ('none','percent','fixed')),
discount_value integer not null default 0 check(discount_value>=0),
minimum_cents integer not null default 0 check(minimum_cents between 0 and 10000000),
max_discount_cents integer not null default 0 check(max_discount_cents between 0 and 1000000),
planned_uses integer not null default 0 check(planned_uses between 0 and 100000),
archived boolean not null default false,
created_by uuid not null,
updated_at timestamptz not null default now(),
created_at timestamptz not null default now(),
check((discount_kind='none' and coupon_code is null and discount_value=0 and max_discount_cents=0 and minimum_cents=0 and planned_uses=0) or
(coupon_code is not null and planned_uses>0 and minimum_cents>=200 and max_discount_cents>0 and ((discount_kind='percent' and discount_value between 1 and 50) or (discount_kind='fixed' and discount_value between 1 and 1000000))))
);
alter table public.marketing_campaigns enable row level security;
revoke all on public.marketing_campaigns from public,anon,authenticated;
grant select,insert,update on public.marketing_campaigns to service_role;
create index marketing_campaigns_recent_idx on public.marketing_campaigns(archived,updated_at desc);
