-- Run as a single transaction against an approved QA target. No payment provider calls.
-- One order with two vendor vouchers and a platform voucher. Everything is rolled back.
begin;
create function pg_temp.qa_line(basket uuid, prod uuid, qty integer) returns jsonb language plpgsql as $$
declare item uuid; p public.products%rowtype; choice uuid;
begin
  select * into p from public.products where id=prod;
  select id into choice from public.product_variants where product_id=prod;
  insert into public.cart_items(cart_id,variant_id,outlet_id,quantity,unit_price) values(basket,choice,p.outlet_id,qty,p.base_price) returning id into item;
  return jsonb_build_object('cart_item_id',item,'vendor_id',p.vendor_id,'product_id',p.id,'outlet_id',p.outlet_id,'variant_id',choice,
    'product_name',p.name,'variant_name','QA','unit_price',p.base_price,'quantity',qty,'line_total',p.base_price*qty,'requires_booking',false);
end $$;
create function pg_temp.qa_pay(actor uuid, basket uuid, key text, codes text, subtotal numeric, discount numeric, lines jsonb) returns jsonb language sql as $$
  select public.checkout_transaction_core(basket,(select array_agg((l->>'cart_item_id')::uuid) from jsonb_array_elements(lines) l),
    key,key,'mock_card',subtotal,discount,subtotal-discount,codes,lines,actor,null,'{}')
$$;
create function pg_temp.qa_refused(actor uuid, basket uuid, codes text, subtotal numeric, discount numeric, lines jsonb, expected text) returns void language plpgsql as $$
begin
  begin
    perform pg_temp.qa_pay(actor,basket,gen_random_uuid()::text,codes,subtotal,discount,lines);
  exception when others then
    if sqlerrm = expected then return; end if;
    raise exception 'wanted % but got %', expected, sqlerrm;
  end;
  raise exception 'accepted, wanted %', expected;
end $$;
do $test$
declare
  actor uuid := gen_random_uuid(); tag text := upper(left(replace(gen_random_uuid()::text,'-',''),10));
  a uuid; b uuid; north uuid; south uuid; elsewhere uuid; pn uuid; ps uuid; pe uuid; basket uuid;
  a10 uuid; b5 uuid; p15 uuid; lines jsonb; receipt jsonb; again jsonb; o uuid; s uuid; codes text; n uuid;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data,created_at,updated_at)
    values(actor,actor::text||'@example.invalid',now(),'{}','{}',now(),now());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  insert into public.vendors(owner_id,name,slug,status) values(actor,'QA A','a'||actor::text,'approved') returning id into a;
  insert into public.vendors(owner_id,name,slug,status) values(actor,'QA B','b'||actor::text,'approved') returning id into b;
  insert into public.outlets(vendor_id,name,slug) values(a,'North','n'||actor::text) returning id into north;
  insert into public.outlets(vendor_id,name,slug) values(a,'South','s'||actor::text) returning id into south;
  insert into public.outlets(vendor_id,name,slug) values(b,'Else','e'||actor::text) returning id into elsewhere;
  update public.outlets set status='active',review_status='approved' where id in (north,south,elsewhere);
  insert into public.products(vendor_id,outlet_id,slug,name,status,review_status,base_price,requires_booking,product_type)
    values(a,north,'pn'||actor::text,'QA N','active','approved',50,false,'product') returning id into pn;
  insert into public.products(vendor_id,outlet_id,slug,name,status,review_status,base_price,requires_booking,product_type)
    values(a,south,'ps'||actor::text,'QA S','active','approved',30,false,'product') returning id into ps;
  insert into public.products(vendor_id,outlet_id,slug,name,status,review_status,base_price,requires_booking,product_type)
    values(b,elsewhere,'pe'||actor::text,'QA E','active','approved',40,false,'product') returning id into pe;
  insert into public.product_variants(product_id,name,is_active) values(pn,'QA',true),(ps,'QA',true),(pe,'QA',true);
  insert into public.inventory(variant_id,outlet_id,quantity)
    select v.id,p.outlet_id,20 from public.product_variants v join public.products p on p.id=v.product_id where p.id in (pn,ps,pe);
  insert into public.carts(user_id) values(actor) returning id into basket;

  insert into public.vouchers(vendor_id,outlet_id,name,code,voucher_type,discount_value,min_spend,max_uses,is_active,review_status,vendor_review_status,redemption_mode)
    values(a,north,'QA A10','A10-'||tag,'percent',10,0,50,true,'approved','approved','online') returning id into a10;
  insert into public.vouchers(vendor_id,name,code,voucher_type,discount_value,min_spend,max_uses,is_active,review_status,vendor_review_status,redemption_mode)
    values(b,'QA B5','B5-'||tag,'fixed',5,0,50,true,'approved','approved','online') returning id into b5;
  insert into public.vouchers(vendor_id,name,code,voucher_type,discount_value,min_spend,max_uses,is_active,review_status,vendor_review_status,redemption_mode)
    values(a,'QA A80','A80-'||tag,'fixed',80,0,50,true,'approved','approved','online'),(b,'QA B40','B40-'||tag,'fixed',40,0,50,true,'approved','approved','online');
  insert into public.vouchers(name,code,voucher_type,discount_value,min_spend,platform_cap,platform_state,platform_editor,created_by,max_uses,per_customer_limit,valid_from,claim_from,valid_until,claim_until,is_active,is_claimable)
    values('QA P15','P15-'||tag,'percent',15,50,10,'draft',actor,actor,10,1,now(),now(),now()+interval '1 day',now()+interval '1 day',false,false) returning id into p15;
  update public.vouchers set platform_state='published',is_active=true,is_claimable=true where id=p15;
  perform public.claim_voucher(p15);

  lines := jsonb_build_array(pg_temp.qa_line(basket,pn,1),pg_temp.qa_line(basket,ps,1),pg_temp.qa_line(basket,pe,1));
  codes := 'P15-'||tag||',A10-'||tag||',B5-'||tag;

  -- Refused before anything is reserved.
  perform pg_temp.qa_refused(actor,basket,'A10-'||tag||',A80-'||tag,120,85,lines,'voucher_combination_invalid');
  perform pg_temp.qa_refused(actor,basket,'A10-'||tag||',NOPE-'||tag,120,5,lines,'voucher_not_available');
  perform pg_temp.qa_refused(actor,basket,codes,120,19.99,lines,'voucher_discount_mismatch');
  perform pg_temp.qa_refused(actor,basket,null,120,5,lines,'invalid_checkout_totals');
  perform pg_temp.qa_refused(actor,basket,'A80-'||tag||',B40-'||tag,120,120,lines,'paid_method_requires_positive_total');
  perform pg_temp.qa_refused(actor,basket,'A80-'||tag||',B40-'||tag,120,119.99,lines,'voucher_covers_order');
  if exists(select 1 from public.voucher_holds where user_id=actor) then raise exception 'refused checkout left a hold'; end if;

  -- Three vouchers on one checkout.
  receipt := pg_temp.qa_pay(actor,basket,'k1'||tag,codes,120,20,lines);
  s := (receipt->>'checkout_session_id')::uuid; o := (receipt->>'order_id')::uuid;
  if (select array_agg(discount_sen order by discount_sen,voucher_id=p15) from public.voucher_holds where checkout_session_id=s and order_id=o and status='held')
    is distinct from array[500,500,1000]::bigint[] then raise exception 'wrong holds'; end if;
  if (select voucher_code from public.orders where id=o) not like '%, P15-'||tag then raise exception 'wrong codes on the order'; end if;
  if exists(select 1 from public.vouchers where id in (a10,b5,p15) and reserved_uses<>1) then raise exception 'not reserved once'; end if;
  if not exists(select 1 from app_private.platform_subsidies where order_id=o and discount_sen=1000 and paid_sen=10000) then raise exception 'wrong subsidy'; end if;
  again := pg_temp.qa_pay(actor,basket,'k1'||tag,codes,120,20,lines);
  if again->>'checkout_session_id' <> s::text or exists(select 1 from public.vouchers where id in (a10,b5,p15) and reserved_uses<>1) then raise exception 'retry reserved again'; end if;

  -- A failed payment gives every use back.
  perform public.finalize_checkout(s,'failed');
  if exists(select 1 from public.vouchers where id in (a10,b5,p15) and (reserved_uses<>0 or uses_count<>0)) then raise exception 'uses not returned'; end if;
  if (select count(*) from public.voucher_holds where checkout_session_id=s and status='released') <> 3 then raise exception 'holds not released'; end if;

  -- A successful one uses each voucher once, at its own discount.
  receipt := pg_temp.qa_pay(actor,basket,'k2'||tag,codes,120,20,lines);
  s := (receipt->>'checkout_session_id')::uuid; o := (receipt->>'order_id')::uuid;
  update public.payments set is_live=false where order_id=o;
  perform public.finalize_checkout(s,'succeeded','mock-'||tag,'evt-'||tag);
  if exists(select 1 from public.vouchers where id in (a10,b5,p15) and (reserved_uses<>0 or uses_count<>1)) then raise exception 'uses not counted once'; end if;
  if (select jsonb_object_agg(voucher_id,discount) from public.voucher_redemptions where order_id=o)
    is distinct from jsonb_build_object(a10,5.00,b5,5.00,p15,10.00) then raise exception 'wrong redemptions'; end if;
  if (select status from public.customer_voucher_claims where voucher_id=p15 and user_id=actor) <> 'redeemed' then raise exception 'claim still open'; end if;

  -- Each vendor pays for its own voucher and the platform for its own.
  if (select gross_sen from public.order_settlements where order_id=o and vendor_id=a) is distinct from 7500 then raise exception 'vendor A gross'; end if;
  if (select gross_sen from public.order_settlements where order_id=o and vendor_id=b) is distinct from 3500 then raise exception 'vendor B gross'; end if;
  if (select (x.line_gross_sen->>i.id::text)::bigint from public.order_items i join public.order_settlements x on x.order_id=i.order_id and x.vendor_id=i.vendor_id
       where i.order_id=o and i.outlet_id=north) is distinct from 4500
    or (select (x.line_gross_sen->>i.id::text)::bigint from public.order_items i join public.order_settlements x on x.order_id=i.order_id and x.vendor_id=i.vendor_id
       where i.order_id=o and i.outlet_id=south) is distinct from 3000 then raise exception 'voucher reached a line it does not cover'; end if;
  perform public.reverse_order_vendor_settlement(o,5000);
  perform public.reverse_order_vendor_settlement(o,5000);
  if (select refunded_sen from app_private.platform_subsidies where order_id=o) is distinct from 5000 then raise exception 'refund counted twice'; end if;

  -- One voucher that may not be used again stops the whole checkout.
  lines := jsonb_build_array(pg_temp.qa_line(basket,pn,2));
  perform pg_temp.qa_refused(actor,basket,'A10-'||tag||',P15-'||tag,100,20,lines,'voucher_customer_limit_reached');
  if (select reserved_uses from public.vouchers where id=a10) <> 0 then raise exception 'refused checkout kept a use'; end if;

  -- A hold made before this change has no discount of its own.
  receipt := pg_temp.qa_pay(actor,basket,'k3'||tag,'A10-'||tag,100,10,lines);
  s := (receipt->>'checkout_session_id')::uuid; o := (receipt->>'order_id')::uuid;
  update public.voucher_holds set discount_sen=null,line_discounts=null,order_id=null where checkout_session_id=s;
  update public.payments set is_live=false where order_id=o;
  perform public.finalize_checkout(s,'succeeded','mock2-'||tag,'evt2-'||tag);
  if (select discount from public.voucher_redemptions where order_id=o and voucher_id=a10) is distinct from 10::numeric then raise exception 'old hold redeemed wrongly'; end if;
  if (select gross_sen from public.order_settlements where order_id=o and vendor_id=a) is distinct from 9000 then raise exception 'old order settled wrongly'; end if;
end $test$;
rollback;
