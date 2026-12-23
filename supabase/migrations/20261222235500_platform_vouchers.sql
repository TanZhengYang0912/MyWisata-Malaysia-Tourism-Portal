-- Platform coupons share the existing claim, hold and single-code checkout path.
-- Only the server can create them. The maximum commitment is cap * quantity.
alter table public.vouchers
  alter column vendor_id drop not null,
  add column platform_cap numeric(12,2),
  add column platform_state text,
  add column platform_editor uuid references public.users(id),
  add constraint voucher_platform_scope check (
    (vendor_id is not null and platform_state is null and platform_cap is null and platform_editor is null)
    or (vendor_id is null and platform_state is not null and platform_state in ('draft','published','paused','archived')
      and created_by is not null and platform_editor is not null
      and outlet_id is null and product_id is null and redemption_mode = 'online'
      and is_active = (platform_state = 'published') and is_claimable = is_active
      and review_status = 'approved' and vendor_review_status = 'approved'
      and platform_cap is not null and platform_cap > 0 and platform_cap < 'Infinity'::numeric
      and discount_value > 0 and ((voucher_type = 'fixed' and discount_value = platform_cap)
        or (voucher_type = 'percent' and discount_value <= 100))
      and max_uses is not null and max_uses between 1 and 1000000
      and per_customer_limit is not null and per_customer_limit between 1 and max_uses
      and min_spend is not null and min_spend >= 0 and min_spend < 'Infinity'::numeric
      and valid_from is not null and valid_until is not null and valid_from < valid_until
      and claim_from is not distinct from valid_from and claim_until is not distinct from valid_until)
  );
-- There are only SELECT policies on vouchers. Remove legacy direct mutation grants too.
revoke insert, update, delete on public.vouchers from public, anon, authenticated;
create index vouchers_platform_browse on public.vouchers(created_at desc,id) where vendor_id is null;

create table public.platform_voucher_history (
  id bigint generated always as identity primary key,
  voucher_id uuid not null references public.vouchers(id),
  actor_id uuid not null references public.users(id),
  state text not null,
  terms jsonb not null,
  recorded_at timestamptz not null default now()
);
create index platform_voucher_history_lookup on public.platform_voucher_history(voucher_id,id desc);
alter table public.platform_voucher_history enable row level security;
revoke all on public.platform_voucher_history from public, anon, authenticated;
grant select on public.platform_voucher_history to service_role;

create function app_private.platform_voucher_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.platform_state <> 'draft' or new.created_by <> new.platform_editor then raise exception 'draft_required'; end if;
  else
    if old.vendor_id is not null or new.created_by <> old.created_by or old.platform_state = 'archived'
      or (old.platform_state <> 'draft' and new.platform_state = 'draft')
      or (old.platform_state = 'draft' and new.platform_state = 'paused') then
      raise exception 'invalid_platform_transition';
    end if;
    if old.platform_state <> 'draft' and
      (new.code,new.name,new.voucher_type,new.discount_value,new.platform_cap,new.min_spend,new.max_uses,new.per_customer_limit,new.valid_from,new.valid_until)
      is distinct from
      (old.code,old.name,old.voucher_type,old.discount_value,old.platform_cap,old.min_spend,old.max_uses,old.per_customer_limit,old.valid_from,old.valid_until)
      then raise exception 'published_terms_locked'; end if;
  end if;
  if new.is_active and new.valid_until <= now() then raise exception 'voucher_expired'; end if;
  insert into public.platform_voucher_history(voucher_id,actor_id,state,terms)
    values(new.id,new.platform_editor,new.platform_state,to_jsonb(new) - 'platform_editor');
  return new;
end $$;
revoke all on function app_private.platform_voucher_audit() from public, anon, authenticated;
create trigger platform_voucher_audit after insert or update of platform_state,platform_editor,code,name,voucher_type,discount_value,
  platform_cap,min_spend,max_uses,per_customer_limit,valid_from,valid_until on public.vouchers
  for each row when (new.vendor_id is null) execute function app_private.platform_voucher_audit();

-- Only checkout creates these snapshots. Never infer historical funding from a reused code.
create table app_private.platform_subsidies (
  order_id uuid primary key references public.orders(id) on delete cascade,
  voucher_id uuid not null references public.vouchers(id),
  discount_sen bigint not null check(discount_sen > 0),
  paid_sen bigint not null check(paid_sen > 0),
  line_discounts jsonb not null default '{}',
  refunded_sen bigint not null default 0 check(refunded_sen between 0 and paid_sen)
);
create index platform_subsidies_voucher on app_private.platform_subsidies(voucher_id);
alter table app_private.platform_subsidies enable row level security;
revoke all on app_private.platform_subsidies from public,anon,authenticated;

-- Rounding cumulative shares avoids losing a sen when splitting a voucher across merchants.
create function app_private.platform_line_discounts(p_order uuid, p_discount bigint)
returns jsonb language sql stable set search_path = '' as $$
  with lines as (
    select id, line_total, sum(line_total) over (order by id) as running, sum(line_total) over () as total
    from public.order_items where order_id = p_order
  )
  select jsonb_object_agg(id, round(p_discount * running / nullif(total,0))
    - round(p_discount * (running-line_total) / nullif(total,0))) from lines
$$;
revoke all on function app_private.platform_line_discounts(uuid,bigint) from public,anon,authenticated;

-- Keep the admin reconciliation report and the transferable balance on the same basis.
create function public.platform_voucher_cost_sen(p_order uuid,p_fee bigint)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce((select round(p_fee * s.refunded_sen::numeric / s.paid_sen)
    + s.discount_sen - round(s.discount_sen * s.refunded_sen::numeric / s.paid_sen)
    from app_private.platform_subsidies s where s.order_id=p_order),0)::bigint
$$;
revoke all on function public.platform_voucher_cost_sen(uuid,bigint) from public,anon,authenticated;
grant execute on function public.platform_voucher_cost_sen(uuid,bigint) to service_role;

-- Preserve the deployed locking, identity, stock and wallet routines. Abort on drift.
do $migration$
declare
  source text;
  changed text;
begin
  source := pg_get_functiondef('public.checkout_transaction_core(uuid,uuid[],text,text,text,numeric,numeric,numeric,text,jsonb,uuid,uuid,jsonb)'::regprocedure);
  if regexp_count(source,'x[.]vendor_id = v_voucher[.]vendor_id') <> 3
    or strpos(source,'IF v_voucher.id IS NOT NULL THEN') = 0
    or strpos(source,'v_eligible_subtotal * v_voucher.discount_value / 100') = 0
    or strpos(source,'IF NOT FOUND THEN RAISE EXCEPTION ''voucher_not_available''; END IF;') = 0
    then raise exception 'checkout definition changed'; end if;
  changed := replace(source,'x.vendor_id = v_voucher.vendor_id','(v_voucher.platform_cap is not null or x.vendor_id = v_voucher.vendor_id)');
  changed := replace(changed,'v_eligible_subtotal * v_voucher.discount_value / 100','v_eligible_subtotal * v_voucher.discount_value / 100, v_voucher.platform_cap');
  changed := replace(changed,'IF NOT FOUND THEN RAISE EXCEPTION ''voucher_not_available''; END IF;',
    $patch$IF NOT FOUND OR v_voucher.vendor_review_status <> 'approved' THEN RAISE EXCEPTION 'voucher_not_available'; END IF;
    IF v_voucher.platform_cap IS NOT NULL AND (p_total <= 0 OR p_discount <= 0 OR p_discount > v_voucher.platform_cap OR v_user IS NULL)
      THEN RAISE EXCEPTION 'voucher_not_applicable'; END IF;$patch$);
  changed := replace(changed,'IF v_voucher.id IS NOT NULL THEN', $patch$IF v_voucher.id IS NOT NULL THEN
  IF v_voucher.platform_cap IS NOT NULL THEN
    INSERT INTO app_private.platform_subsidies(order_id,voucher_id,discount_sen,paid_sen,line_discounts)
      VALUES(v_order_id,v_voucher.id,round(p_discount*100),round(p_total*100),
        app_private.platform_line_discounts(v_order_id,round(p_discount*100)::bigint));
  END IF;$patch$);
  execute changed;

  source := pg_get_functiondef('public.settle_order_vendor_earnings(uuid)'::regprocedure);
  changed := replace(source,'v_total_sen := ROUND(v_order.total_amount * 100)::BIGINT;',
    $patch$v_total_sen := ROUND(v_order.total_amount * 100)::BIGINT
      + coalesce((select discount_sen from app_private.platform_subsidies where order_id=p_order_id),0);$patch$);
  if changed = source then raise exception 'settlement definition changed'; end if;
  execute changed;

  source := pg_get_functiondef('public.reverse_order_vendor_settlement(uuid,bigint)'::regprocedure);
  changed := replace(source,'v_fraction  NUMERIC;', 'v_fraction NUMERIC; platform_refund bigint;');
  changed := replace(changed,'FOR v_row IN', $patch$
  UPDATE app_private.platform_subsidies
    SET refunded_sen = CASE WHEN p_refund_amount_sen IS NULL THEN paid_sen
      ELSE greatest(refunded_sen,least(paid_sen,p_refund_amount_sen)) END
    WHERE order_id=p_order_id RETURNING refunded_sen INTO platform_refund;
  IF FOUND THEN v_fraction := platform_refund::numeric / v_total_sen; END IF;
  FOR v_row IN$patch$);
  changed := replace(changed,'ROUND(v_row.vendor_net_sen * v_fraction)::BIGINT',
    'ROUND(v_row.vendor_net_sen * v_fraction)::BIGINT - CASE WHEN platform_refund is null THEN 0 ELSE v_row.reversed_amount_sen END');
  if strpos(changed,'platform_refund bigint')=0 or strpos(changed,'INTO platform_refund')=0 or strpos(changed,'WHEN platform_refund is null')=0 then
    raise exception 'reversal definition changed'; end if;
  execute changed;

  source := pg_get_functiondef('app_private.platform_earned_confirmed_sen()'::regprocedure);
  changed := replace(source,'c.fee_sen - coalesce(a.amount_sen, 0)',
    'c.fee_sen - public.platform_voucher_cost_sen(c.order_id,c.fee_sen::bigint) - coalesce(a.amount_sen, 0)');
  if changed = source then raise exception 'platform earnings definition changed'; end if;
  execute changed;
  source := pg_get_functiondef('public.get_admin_order_money_reconciliation(timestamptz,timestamptz,text,text,text,integer,integer)'::regprocedure);
  changed := replace(source, 'settlement.platform_fee_sen - COALESCE(affiliate.payout_sen, 0)',
    'settlement.platform_fee_sen - public.platform_voucher_cost_sen(order_row.id,settlement.platform_fee_sen) - COALESCE(affiliate.payout_sen, 0)');
  if changed = source then raise exception 'reconciliation definition changed'; end if;
  execute changed;
end $migration$;

-- Reconcile only completed refunds. Use cumulative sen so retries and split
-- refunds round against the original amount, not against a shrinking balance.
create function app_private.reconcile_platform_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  cumulative bigint;
begin
  if not exists(select 1 from app_private.platform_subsidies where order_id = new.order_id) then return new; end if;
  perform 1 from public.orders where id = new.order_id for update;
  select round(sum(amount)*100)::bigint into cumulative from public.refunds
    where order_id = new.order_id and status = 'processed';
  if cumulative > 0 then
    perform public.reverse_order_vendor_settlement(new.order_id,cumulative);
  end if;
  return new;
end $$;
revoke all on function app_private.reconcile_platform_refund() from public,anon,authenticated;
create trigger platform_refund_processed after insert or update of status on public.refunds
  for each row when (new.status = 'processed') execute function app_private.reconcile_platform_refund();

create function public.platform_voucher_stats(ids uuid[])
returns table(voucher_id uuid, claims bigint, spent_sen bigint, held_sen bigint)
language sql stable security definer set search_path = '' as $$
  select v.id, (select count(*) from public.customer_voucher_claims c where c.voucher_id=v.id),
    coalesce(sum(s.discount_sen-round(s.discount_sen*s.refunded_sen::numeric/s.paid_sen))
      filter(where o.status in ('paid','completed')),0)::bigint,
    coalesce(sum(s.discount_sen) filter(where o.status='pending_payment' and exists (
      select 1 from public.checkout_sessions cs join public.voucher_holds h on h.checkout_session_id=cs.id
      where cs.order_id=s.order_id and h.status='held')),0)::bigint
  from public.vouchers v left join app_private.platform_subsidies s on v.id=s.voucher_id
    left join public.orders o on o.id=s.order_id
  where v.id=any(ids[1:50]) and v.vendor_id is null group by v.id
$$;
revoke all on function public.platform_voucher_stats(uuid[]) from public,anon,authenticated;
grant execute on function public.platform_voucher_stats(uuid[]) to service_role;
