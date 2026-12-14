
create table public.vip_members (
 id uuid primary key default gen_random_uuid(),
 name text not null check(char_length(name) between 2 and 100),
 phone text not null unique check(phone ~ '^55[1-9][0-9][0-9]{8,9}$'),
 city text not null check(char_length(city) between 2 and 80),
 source text not null check(source in ('site','instagram','balcao','whatsapp','indicacao','outro')),
 status text not null default 'pending' check(status in ('pending','active','withdrawn')),
 consent_version text not null default 'vip-v1',
 consent_requested_at timestamptz not null default now(),
 confirmed_at timestamptz,
 withdrawn_at timestamptz,
 confirmed_by uuid,
 created_at timestamptz not null default now(),
 check(status <> 'active' or confirmed_at is not null)
);
create table public.vip_settings (
 id integer primary key check(id=1),
 group_url text check(group_url is null or group_url ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9_-]{12,100}$'),
 enrollment_enabled boolean not null default false,
 updated_at timestamptz not null default now()
);
insert into public.vip_settings(id) values (1);
alter table public.vip_members enable row level security;
alter table public.vip_settings enable row level security;
revoke all on public.vip_members,public.vip_settings from public,anon,authenticated;
grant select,insert,update on public.vip_members,public.vip_settings to service_role;
create index vip_members_status_created_idx on public.vip_members(status,created_at desc);
create or replace function public.vip_request_membership(p_name text,p_phone text,p_city text,p_source text)
returns text language plpgsql security invoker set search_path = '' as $$
begin
 if current_setting('role',true) is distinct from 'service_role' then return 'disabled'; end if;
 perform pg_catalog.pg_advisory_xact_lock(870294531);
 if not exists(select 1 from public.vip_settings where id=1 and enrollment_enabled) then return 'disabled'; end if;
 if exists(select 1 from public.vip_members where phone=p_phone) then return 'received'; end if;
 if (select count(*) from public.vip_members where created_at > now()-interval '1 hour')>=100 then return 'busy'; end if;
 if (select count(*) from public.vip_members where created_at > now()-interval '1 day')>=500 then return 'busy'; end if;
 insert into public.vip_members(name,phone,city,source) values(p_name,p_phone,p_city,p_source) on conflict(phone) do nothing;
 return 'received';
end $$;
revoke all on function public.vip_request_membership(text,text,text,text) from public,anon,authenticated;
grant execute on function public.vip_request_membership(text,text,text,text) to service_role;
