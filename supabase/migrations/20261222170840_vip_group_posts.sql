create table public.vip_group_posts (
 id uuid primary key default gen_random_uuid(),
 campaign_key text not null unique check (length(campaign_key) between 1 and 160),
 message text not null check (length(message) between 1 and 4000),
 group_url text not null check (group_url ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9_-]{22}$'),
 group_jid text check (group_jid is null or group_jid ~ '^[0-9]+(-[0-9]+)?@g\.us$'),
 state text not null default 'draft' check (state in ('draft','queued','sending','sent','failed','uncertain')),
 created_at timestamptz not null default now(),
 claimed_at timestamptz,
 sent_at timestamptz,
 provider_id text,
 error_code text,
 check (state <> 'sent' or (sent_at is not null and provider_id is not null and group_jid is not null))
);
alter table public.vip_group_posts enable row level security;
revoke all on public.vip_group_posts from public, anon, authenticated;
grant select,insert,update on public.vip_group_posts to service_role;
comment on table public.vip_group_posts is 'Publicações autorizadas ao grupo VIP, isoladas dos convites individuais. Nunca repetir automaticamente envios incertos.';