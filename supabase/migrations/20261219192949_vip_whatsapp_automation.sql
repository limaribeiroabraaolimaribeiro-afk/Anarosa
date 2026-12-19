-- Clube VIP: fila privada de confirmações e convites, independente do chatbot.
-- O envio fica desativado até a validação do deploy e da conexão.
create table public.vip_whatsapp_config (
 id integer primary key check(id=1),
 enabled boolean not null default false,
 worker_hash text not null check(worker_hash ~ '^[0-9a-f]{64}$'),
 last_check_at timestamptz,
 last_check_status text
);
create table public.vip_whatsapp_outbox (
 member_id uuid not null references public.vip_members(id) on delete cascade,
 kind text not null check(kind in ('confirmation','invite')),
 state text not null default 'queued' check(state in ('queued','sending','sent','failed','uncertain','skipped')),
 created_at timestamptz not null default now(),
 claimed_at timestamptz,
 sent_at timestamptz,
 confirm_hash text unique,
 confirm_expires_at timestamptz,
 provider_id text,
 error_code text,
 primary key(member_id,kind)
);
create index vip_whatsapp_outbox_queue_idx on public.vip_whatsapp_outbox(created_at) where state='queued';
alter table public.vip_whatsapp_config enable row level security;
alter table public.vip_whatsapp_outbox enable row level security;
revoke all on public.vip_whatsapp_config,public.vip_whatsapp_outbox from public,anon,authenticated;
grant select,update on public.vip_whatsapp_config to service_role;
grant select,insert,update on public.vip_whatsapp_outbox to service_role;

-- Secret per-worker generated inside the database; only its digest is read by Edge.
do $$
declare k text := encode(extensions.gen_random_bytes(32),'hex');
begin
 insert into private.integration_settings(key,value) values ('vip_whatsapp_worker_secret',k);
 insert into public.vip_whatsapp_config(id,worker_hash)
 values(1,encode(extensions.digest(k,'sha256'),'hex'));
end $$;

create or replace function public.vip_whatsapp_enqueue() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.status='pending' and tg_op='INSERT' then
  insert into public.vip_whatsapp_outbox(member_id,kind) values(new.id,'confirmation') on conflict do nothing;
 elsif new.status='active' and (tg_op='INSERT' or old.status is distinct from 'active') then
  update public.vip_whatsapp_outbox set state='skipped' where member_id=new.id and kind='confirmation' and state='queued';
  insert into public.vip_whatsapp_outbox(member_id,kind) values(new.id,'invite') on conflict do nothing;
 elsif new.status='withdrawn' then
  update public.vip_whatsapp_outbox set state='skipped',confirm_hash=null where member_id=new.id and state in ('queued','failed');
 end if;
 return new;
end $$;
revoke all on function public.vip_whatsapp_enqueue() from public,anon,authenticated;
grant execute on function public.vip_whatsapp_enqueue() to service_role;
create trigger vip_whatsapp_enqueue_trigger after insert or update of status on public.vip_members
for each row execute function public.vip_whatsapp_enqueue();

-- Os cadastros anteriores são incluídos uma única vez; o proprietário autorizou os convites existentes.
insert into public.vip_whatsapp_outbox(member_id,kind)
select id,case when status='active' then 'invite' else 'confirmation' end
from public.vip_members where status in ('pending','active') and consent_version='vip-v1'
on conflict do nothing;

create or replace function public.vip_whatsapp_claim()
returns table(member_id uuid,kind text,phone text,display_name text,group_url text,token text)
language plpgsql security invoker set search_path='' as $$
declare r record; t text; g text;
begin
 if current_setting('role',true) is distinct from 'service_role' then return; end if;
 if not exists(select 1 from public.vip_whatsapp_config where id=1 and enabled) then return; end if;
 select s.group_url into g from public.vip_settings s where s.id=1 and s.enrollment_enabled;
 if not found then return; end if;
 update public.vip_whatsapp_outbox n set state='uncertain',error_code='worker_interrupted'
 where n.state='sending' and n.claimed_at<now()-interval '5 minutes';
 -- Serialize claims between overlapping cron requests.
 if not pg_catalog.pg_try_advisory_xact_lock(870294532) then return; end if;
 if exists(select 1 from public.vip_whatsapp_outbox n where n.state='sending') then return; end if;
 select n.member_id,n.kind,m.phone,m.name into r
 from public.vip_whatsapp_outbox n join public.vip_members m on m.id=n.member_id
 where n.state='queued' and m.consent_version='vip-v1' and
 ((n.kind='confirmation' and m.status='pending') or (n.kind='invite' and m.status='active' and g is not null))
 order by n.created_at,n.member_id limit 1 for update of n skip locked;
 if not found then return; end if;
 if r.kind='confirmation' then t:=encode(extensions.gen_random_bytes(32),'hex'); end if;
 update public.vip_whatsapp_outbox n set state='sending',claimed_at=now(),
 confirm_hash=case when t is not null then encode(extensions.digest(t,'sha256'),'hex') end,
 confirm_expires_at=case when t is not null then now()+interval '7 days' end
 where n.member_id=r.member_id and n.kind=r.kind;
 return query select r.member_id,r.kind,r.phone,r.name,g,t;
end $$;
revoke all on function public.vip_whatsapp_claim() from public,anon,authenticated;
grant execute on function public.vip_whatsapp_claim() to service_role;

create or replace function public.vip_whatsapp_confirm(p_token text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare mid uuid;
begin
 if current_setting('role',true) is distinct from 'service_role' or p_token !~ '^[0-9a-f]{64}$' then return false; end if;
 select n.member_id into mid from public.vip_whatsapp_outbox n
 where n.kind='confirmation' and n.confirm_hash=encode(extensions.digest(p_token,'sha256'),'hex')
 and n.confirm_expires_at>now() and n.state in ('sending','sent','uncertain');
 if not found then return false; end if;
 update public.vip_members m set status='active',confirmed_at=now()
 where m.id=mid and m.status='pending' and m.consent_version='vip-v1';
 if not found then return false; end if;
 update public.vip_whatsapp_outbox n set confirm_hash=null,confirm_expires_at=null where n.member_id=mid and n.kind='confirmation';
 return true;
end $$;
revoke all on function public.vip_whatsapp_confirm(text) from public,anon,authenticated;
grant execute on function public.vip_whatsapp_confirm(text) to service_role;

-- Cron does not expose or return its credential; no request when disabled.
create or replace function private.vip_whatsapp_tick() returns void
language plpgsql security invoker set search_path='' as $$
declare k text;
begin
 if not exists(select 1 from public.vip_whatsapp_config where id=1 and enabled) then return; end if;
 select value into k from private.integration_settings where key='vip_whatsapp_worker_secret';
 if k is null then return; end if;
 perform net.http_post(url:='https://gpmbkptimjipqsayrvce.supabase.co/functions/v1/vip-whatsapp-worker',
 headers:=jsonb_build_object('content-type','application/json','x-vip-worker-key',k),
 body:='{}'::jsonb,timeout_milliseconds:=25000);
end $$;
revoke all on function private.vip_whatsapp_tick() from public,anon,authenticated;
select cron.schedule('vip-whatsapp-tick','* * * * *',$$select private.vip_whatsapp_tick();$$);
