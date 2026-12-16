create table public.gestao_product_costs (
  bling_id text primary key check (bling_id ~ '^[1-9][0-9]{0,15}$'),
  sku text not null check (length(sku) between 1 and 160),
  cost_cents integer not null check (cost_cents >= 0),
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  updated_by uuid not null
);
create table public.gestao_product_cost_history (
  operation_key uuid primary key,
  bling_id text not null references public.gestao_product_costs(bling_id),
  sku text not null,
  previous_cents integer check (previous_cents >= 0),
  cost_cents integer not null check (cost_cents >= 0),
  expected_revision uuid,
  revision uuid not null,
  actor uuid not null,
  created_at timestamptz not null default now()
);
alter table public.gestao_product_costs enable row level security;
alter table public.gestao_product_cost_history enable row level security;
revoke all on public.gestao_product_costs, public.gestao_product_cost_history from public, anon, authenticated;
grant select, insert, update on public.gestao_product_costs to service_role;
grant select, insert on public.gestao_product_cost_history to service_role;
create function public.gestao_set_unit_cost(p_id text,p_sku text,p_cents integer,p_expected uuid,p_operation uuid,p_actor uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  old_row public.gestao_product_costs%rowtype;
  new_row public.gestao_product_costs%rowtype;
  past public.gestao_product_cost_history%rowtype;
begin
  if p_id is null or p_id !~ '^[1-9][0-9]{0,15}$' or p_sku is null or length(p_sku) not between 1 and 160 or p_cents is null or p_cents < 0 or p_operation is null or p_actor is null then
    return jsonb_build_object('ok',false,'error','invalid_input');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('gestao-cost-op:'||p_operation::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('gestao-cost-product:'||p_id,0));
  select * into past from public.gestao_product_cost_history where operation_key=p_operation;
  if found then
    if past.bling_id<>p_id or past.sku<>p_sku or past.cost_cents<>p_cents or past.actor<>p_actor or past.expected_revision is distinct from p_expected then
      return jsonb_build_object('ok',false,'error','operation_conflict');
    end if;
    select * into old_row from public.gestao_product_costs where bling_id=p_id;
    if old_row.revision is distinct from past.revision then return jsonb_build_object('ok',false,'error','stale_operation'); end if;
    return jsonb_build_object('ok',true,'blingId',p_id,'sku',p_sku,'precoCusto',past.cost_cents::numeric/100,'revision',past.revision,'source','gestao','replayed',true);
  end if;
  if not exists (select 1 from public.store_products where bling_id::text=p_id and sku=p_sku union all select 1 from public.store_product_variants where bling_id::text=p_id and sku=p_sku)
    or exists (select 1 from public.store_products where bling_id::text=p_id and sku is distinct from p_sku union all select 1 from public.store_product_variants where bling_id::text=p_id and sku is distinct from p_sku) then
    return jsonb_build_object('ok',false,'error','sku_not_confirmed');
  end if;
  select * into old_row from public.gestao_product_costs where bling_id=p_id;
  if old_row.revision is distinct from p_expected then return jsonb_build_object('ok',false,'error','revision_conflict'); end if;
  insert into public.gestao_product_costs (bling_id,sku,cost_cents,updated_by)
    values(p_id,p_sku,p_cents,p_actor)
    on conflict(bling_id) do update set sku=excluded.sku,cost_cents=excluded.cost_cents,updated_by=excluded.updated_by,updated_at=now(),revision=gen_random_uuid()
    returning * into new_row;
  insert into public.gestao_product_cost_history(operation_key,bling_id,sku,previous_cents,cost_cents,expected_revision,revision,actor)
    values(p_operation,p_id,p_sku,old_row.cost_cents,p_cents,p_expected,new_row.revision,p_actor);
  return jsonb_build_object('ok',true,'blingId',p_id,'sku',p_sku,'precoCusto',new_row.cost_cents::numeric/100,'revision',new_row.revision,'source','gestao');
end;
$$;
revoke all on function public.gestao_set_unit_cost(text,text,integer,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.gestao_set_unit_cost(text,text,integer,uuid,uuid,uuid) to service_role;
