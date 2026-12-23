-- Only outlet voucher decisions use the imperative verbs. Staff decisions
-- keep their existing past-tense actions and delivery trigger.
alter table public.content_reviews
  drop constraint content_reviews_action_check,
  add constraint content_reviews_action_check check (
    action in ('submitted','approved','change_requested','rejected')
    or (entity_type = 'voucher' and action in ('approve','reject'))
  );

alter table public.vouchers add constraint voucher_business_terms_check check (
  discount_value >= 0 and discount_value < 'Infinity'::numeric
  and min_spend >= 0 and min_spend < 'Infinity'::numeric
  and (voucher_type = 'bogo' or discount_value > 0)
  and (voucher_type <> 'percent' or discount_value <= 100)
  and (voucher_type <> 'bogo' or (product_id is not null
    and coalesce(buy_quantity, 0) > 0 and coalesce(free_quantity, 0) > 0))
  and (max_uses is null or max_uses > 0)
  and (valid_from is null or valid_until is null or valid_from < valid_until)
);

create function public.review_vendor_voucher_atomic(
  p_vendor uuid, p_actor uuid, p_voucher uuid, p_version timestamptz, p_action text, p_note text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v public.vouchers%rowtype;
  receipt jsonb;
begin
  if p_action is null or p_action not in ('approve','reject') or length(p_note) > 500 then
    raise exception 'invalid_review';
  end if;
  perform 1 from public.vendors where id = p_vendor and owner_id = p_actor
    and status = 'approved' and kind = 'shop' for share;
  if not found then raise exception 'vendor_scope_changed'; end if;

  update public.vouchers set
    vendor_review_status = case when p_action = 'approve' then 'approved' else 'rejected' end,
    vendor_review_note = nullif(btrim(p_note), ''), vendor_reviewed_by = p_actor,
    vendor_reviewed_at = clock_timestamp(),
    is_active = (p_action = 'approve' and review_status = 'approved')
  where id = p_voucher and vendor_id = p_vendor and updated_at = p_version
    and vendor_review_status = 'pending' and review_status in ('approved','pending_review')
  returning * into v;
  if not found then raise exception 'voucher_review_conflict'; end if;

  insert into public.content_reviews(entity_type,entity_id,vendor_id,reviewer_id,action,note)
    values ('voucher',v.id,p_vendor,p_actor,p_action,v.vendor_review_note);
  select public.record_server_audit_and_notify(
    p_actor, ('voucher.vendor.' || p_action)::varchar, 'voucher', v.id,
    jsonb_build_object('vendor_review_status','pending'),
    jsonb_build_object('vendor_review_status',v.vendor_review_status,
      'vendor_review_note',v.vendor_review_note,'vendor_reviewed_by',p_actor,
      'vendor_reviewed_at',v.vendor_reviewed_at,'is_active',v.is_active),
    v.vendor_review_note, '[]'::jsonb
  ) into receipt;
  if receipt->>'audit_id' is null then raise exception 'audit_unavailable'; end if;
  return to_jsonb(v);
end;
$$;

-- All variant writers lock the product first, then the requested stock row.
-- The tenant and manager assignment are rechecked inside the transaction.
create function public.write_vendor_variant_atomic(
  p_vendor uuid, p_actor uuid, p_outlet uuid, p_product uuid, p_variant uuid, p_body jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  prod public.products%rowtype;
  item public.product_variants%rowtype;
  stock public.inventory%rowtype;
  qty integer := (p_body->>'quantity')::integer;
  delta numeric := (p_body->>'priceOffset')::numeric;
  make_default boolean := coalesce((p_body->>'isDefault')::boolean,false);
  next_status text;
  changed boolean := false;
begin
  perform 1 from public.outlet_managers m
    join public.outlets o on o.id=m.outlet_id
    join public.vendors v on v.id=o.vendor_id
    where m.user_id=p_actor and o.id=p_outlet and v.id=p_vendor
      and v.status='approved' and v.kind='shop' for share of m,o,v;
  if not found then raise exception 'vendor_scope_changed'; end if;
  select * into prod from public.products where id=p_product and vendor_id=p_vendor for update;
  if not found then raise exception 'variant_not_found'; end if;
  if prod.outlet_id is distinct from p_outlet then
    if prod.outlet_id is not null then raise exception 'vendor_scope_changed'; end if;
    perform 1 from public.outlet_offers where product_id=p_product and outlet_id=p_outlet
      and status='active' for share;
    if not found then raise exception 'vendor_scope_changed'; end if;
  end if;
  if p_variant is not null then
    select * into item from public.product_variants where id=p_variant and product_id=p_product for update;
    if not found then raise exception 'variant_not_found'; end if;
  end if;
  if delta is not null and (abs(delta)>100000 or delta<>round(delta,2)
    or prod.base_price+delta<0 or exists (
      select 1 from public.outlet_offers where product_id=p_product and status='active' and price+delta<0
    )) then raise exception 'invalid_variant_price'; end if;
  if qty is not null and (qty<0 or qty>999999 or prod.requires_booking or prod.product_type='digital') then
    raise exception 'invalid_variant_quantity';
  end if;

  if qty is not null then
    select * into stock from public.inventory where variant_id=p_variant and outlet_id=p_outlet for update;
    if coalesce(stock.reserved,0)>qty
      or (p_body ? 'expectedReserved' and coalesce(stock.reserved,0) is distinct from (p_body->>'expectedReserved')::integer)
      or (p_body ? 'expectedUpdatedAt' and stock.updated_at is distinct from (p_body->>'expectedUpdatedAt')::timestamptz)
    then
      return jsonb_build_object('conflict',jsonb_build_object('currentQuantity',stock.quantity,
        'currentReserved',stock.reserved,'currentUpdatedAt',stock.updated_at));
    end if;
  end if;
  if make_default then
    update public.product_variants set is_default=false
      where product_id=p_product and is_default and id is distinct from p_variant;
    changed := found;
  end if;
  if p_variant is null then
    insert into public.product_variants(product_id,name,price_offset,is_default,sku)
      values (p_product,p_body->>'name',coalesce(delta,0),make_default,p_body->>'sku')
      returning * into item;
    changed := true;
    if not prod.requires_booking and prod.product_type<>'digital' then qty:=coalesce(qty,0); end if;
  elsif (p_body ? 'name' and item.name is distinct from p_body->>'name')
    or (delta is not null and item.price_offset is distinct from delta)
    or (p_body ? 'sku' and item.sku is distinct from p_body->>'sku')
    or (make_default and not item.is_default)
    or (p_body ? 'isActive' and item.is_active is distinct from (p_body->>'isActive')::boolean) then
    update public.product_variants set name=coalesce(p_body->>'name',name),
      price_offset=coalesce(delta,price_offset), sku=coalesce(p_body->>'sku',sku),
      is_default=make_default or is_default, is_active=coalesce((p_body->>'isActive')::boolean,is_active)
      where id=p_variant and product_id=p_product returning * into item;
    changed := true;
  end if;
  if qty is not null and stock.quantity is distinct from qty then
    if stock.id is null then
      insert into public.inventory(variant_id,outlet_id,quantity,reserved) values(item.id,p_outlet,qty,0);
    else
      update public.inventory set quantity=qty,updated_at=clock_timestamp() where id=stock.id;
    end if;
    changed := true;
  end if;
  if changed and p_variant is not null and (qty is not null or p_body ? 'isActive')
    and not prod.requires_booking and prod.product_type<>'digital' and prod.status<>'archived' then
    next_status := case when prod.review_status='approved' and exists (
      select 1 from public.product_variants pv join public.inventory i on i.variant_id=pv.id
      where pv.product_id=p_product and pv.is_active and i.quantity>i.reserved
    ) then 'active' else 'inactive' end;
    update public.products set status=next_status where id=p_product and status is distinct from next_status;
  end if;
  return jsonb_build_object('changed',changed,'variant',to_jsonb(item) || jsonb_build_object(
    'inventory',coalesce((select jsonb_agg(to_jsonb(i)) from public.inventory i
      where i.variant_id=item.id and i.outlet_id=p_outlet),'[]'::jsonb)));
end;
$$;

-- Preserve badge totals across tabs but transfer at most one page.
create function public.vendor_voucher_page(
  p_vendor uuid, p_outlets uuid[], p_query text, p_status text, p_page int, p_size int
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with scoped as materialized (
    select id,created_at,case
      when vendor_review_status='rejected' then 'rejected'
      when review_status<>'approved' then review_status
      when vendor_review_status='pending' then 'pending_review'
      when not is_active then 'inactive'
      when valid_from>now() then 'scheduled'
      when valid_until<now() or uses_count>=max_uses then 'expired'
      else 'active' end as badge
    from public.vouchers where vendor_id=p_vendor
      and (p_outlets is null or outlet_id=any(p_outlets))
      and (coalesce(p_query,'')='' or code ilike '%'||p_query||'%' or name ilike '%'||p_query||'%')
  ), filtered as (
    select * from scoped where p_status='all' or badge=p_status
  ), page_rows as (
    select * from filtered order by created_at desc,id desc
    limit least(50,greatest(1,p_size))
    offset (greatest(p_page,1)::bigint-1)*least(50,greatest(1,p_size))
  )
  select jsonb_build_object(
    'total',(select count(*) from filtered),
    'stats',coalesce((select jsonb_object_agg(badge,n) from (
      select badge,count(*) n from scoped group by badge
    ) counts),'{}'::jsonb),
    'items',coalesce((select jsonb_agg(to_jsonb(v) || jsonb_build_object(
      'status',r.badge,'outlets',case when o.id is not null then
        jsonb_build_object('id',o.id,'name',o.name,'city',o.city,'state',o.state) end
    ) order by r.created_at desc,r.id desc)
    from page_rows r join public.vouchers v on v.id=r.id
    left join public.outlets o on o.id=v.outlet_id and o.vendor_id=v.vendor_id),'[]'::jsonb)
  );
$$;

-- Filter before pagination. The detail query rechecks vendor and outlet scope.
create function public.vendor_booking_page(
  p_vendor uuid, p_outlets uuid[], p_query text, p_status text, p_page int, p_size int,
  p_from timestamptz, p_to timestamptz, p_product uuid, p_booking uuid
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with scoped as materialized (
    select b.id,b.status,b.created_at,b.customer_id,b.slot_id,i.product_id,i.product_name,b.display_id
    from public.bookings b join public.order_items i on i.id=b.order_item_id
    where i.vendor_id=p_vendor and i.outlet_id=any(p_outlets)
  ), filtered as (
    select s.id,s.created_at from scoped s join public.booking_slots bs on bs.id=s.slot_id
    where (p_booking is null or s.id=p_booking) and (p_product is null or s.product_id=p_product)
      and (p_from is null or bs.starts_at>=p_from) and (p_to is null or bs.starts_at<=p_to)
      and (p_status='all' or s.status=p_status)
      and (coalesce(p_query,'')='' or s.display_id ilike '%'||p_query||'%'
        or s.product_name ilike '%'||p_query||'%' or exists(
          select 1 from public.users u where u.id=s.customer_id and
            (u.full_name ilike '%'||p_query||'%' or u.email ilike '%'||p_query||'%')
        ))
  ), page_rows as (
    select * from filtered order by created_at desc,id desc
    limit least(50,greatest(1,p_size))
    offset (greatest(p_page,1)::bigint-1)*least(50,greatest(1,p_size))
  )
  select jsonb_build_object(
    'total',(select count(*) from filtered),
    'stats',coalesce((select jsonb_object_agg(status,n) from (
      select status,count(*) n from scoped group by status
    ) counts),'{}'::jsonb),
    'ids',coalesce((select jsonb_agg(id order by created_at desc,id desc) from page_rows),'[]'::jsonb)
  );
$$;

revoke all on function public.review_vendor_voucher_atomic(uuid,uuid,uuid,timestamptz,text,text),
  public.write_vendor_variant_atomic(uuid,uuid,uuid,uuid,uuid,jsonb),
  public.vendor_voucher_page(uuid,uuid[],text,text,int,int),
  public.vendor_booking_page(uuid,uuid[],text,text,int,int,timestamptz,timestamptz,uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.review_vendor_voucher_atomic(uuid,uuid,uuid,timestamptz,text,text),
  public.write_vendor_variant_atomic(uuid,uuid,uuid,uuid,uuid,jsonb),
  public.vendor_voucher_page(uuid,uuid[],text,text,int,int),
  public.vendor_booking_page(uuid,uuid[],text,text,int,int,timestamptz,timestamptz,uuid,uuid)
  to service_role;
