-- Run as a single transaction against an approved QA target. No payment provider calls.
-- The actor, merchant, inventory, orders, holds and simulated settlement are all rolled back.
begin;
do $test$
declare actor uuid; v uuid; o uuid; shop uuid; branch uuid; prod uuid; choice uuid; basket uuid; item uuid; lines jsonb; receipt jsonb;
begin
  actor:=gen_random_uuid();
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data,created_at,updated_at)
    values(actor,actor::text||'@example.invalid',now(),'{}','{}',now(),now());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  insert into public.vouchers(name,code,voucher_type,discount_value,min_spend,platform_cap,platform_state,platform_editor,created_by,max_uses,per_customer_limit,valid_from,claim_from,valid_until,claim_until,is_active,is_claimable)
    values ('QA rollback only','QA-'||gen_random_uuid(),'percent',15,50,10,'draft',actor,actor,10,1,now(),now(),now()+interval '1 day',now()+interval '1 day',false,false) returning id into v;
  begin
    update public.vouchers set discount_value=-1 where id=v;
    raise exception 'negative accepted';
  exception when check_violation then null; end;
  update public.vouchers set platform_state='published',is_active=true,is_claimable=true where id=v;
  perform public.claim_voucher(v);
  perform public.claim_voucher(v);
  if (select count(*) from public.customer_voucher_claims where voucher_id=v) <> 1 then raise exception 'duplicate claim'; end if;
  update public.vouchers set platform_state='paused',is_active=false,is_claimable=false where id=v;
  if (select count(*) from public.platform_voucher_history where voucher_id=v) <> 3 then raise exception 'history'; end if;
  if not exists(select 1 from public.platform_voucher_stats(array[v]) where claims=1 and spent_sen=0) then raise exception 'stats'; end if;
  insert into public.orders(user_id,status,subtotal,discount_amount,total_amount) values(actor,'draft',100,10,90) returning id into o;
  insert into app_private.platform_subsidies(order_id,voucher_id,discount_sen,paid_sen) values(o,v,1000,9000);
  insert into public.vendors(owner_id,name,slug,status) values(actor,'QA rollback',actor::text,'approved') returning id into shop;
  insert into public.outlets(vendor_id,name,slug) values(shop,'QA',shop::text) returning id into branch;
  insert into public.order_items(order_id,vendor_id,outlet_id,product_name,unit_price,line_total) values(o,shop,branch,'QA',33.33,33.33),(o,shop,branch,'QA2',66.67,66.67);
  if (select sum(value::int) from jsonb_each_text(app_private.platform_line_discounts(o,1000))) is distinct from 1000::bigint then raise exception 'incorrect line allocation'; end if;
  insert into public.payments(order_id,method,amount,status,is_live) values(o,'mock_card',90,'succeeded',false);
  update public.orders set status='paid' where id=o;
  if (select sum(gross_sen) from public.order_settlements where order_id=o) is distinct from 10000::numeric then raise exception 'incorrect settlement'; end if;
  perform public.reverse_order_vendor_settlement(o,4500);
  perform public.reverse_order_vendor_settlement(o,4500);
  if (select round(discount_sen*refunded_sen::numeric/paid_sen) from app_private.platform_subsidies where order_id=o) <> 500 then raise exception 'partial reversal'; end if;
  if public.platform_voucher_cost_sen(o,1000) <> 1000 or public.platform_voucher_cost_sen(o,0) <> 500 then raise exception 'incorrect fee or subsidy'; end if;
  perform public.reverse_order_vendor_settlement(o,null);
  if (select refunded_sen from app_private.platform_subsidies where order_id=o) <> 9000 then raise exception 'full reversal'; end if;
  perform app_private.platform_earned_confirmed_sen();
  update public.vouchers set platform_state='published',is_active=true,is_claimable=true where id=v;
  update public.outlets set status='active',review_status='approved' where id=branch;
  insert into public.products(vendor_id,outlet_id,slug,name,status,review_status,base_price,requires_booking,product_type)
    values(shop,branch,branch::text,'QA','active','approved',100,false,'product') returning id into prod;
  insert into public.product_variants(product_id,name,is_active) values(prod,'QA',true) returning id into choice;
  insert into public.inventory(variant_id,outlet_id,quantity) values(choice,branch,3);
  insert into public.carts(user_id) values(actor) returning id into basket;
  insert into public.cart_items(cart_id,variant_id,outlet_id,quantity,unit_price) values(basket,choice,branch,1,100) returning id into item;
  lines:=jsonb_build_array(jsonb_build_object('cart_item_id',item,'vendor_id',shop,'product_id',prod,'outlet_id',branch,'variant_id',choice,
    'product_name','QA','variant_name','QA','unit_price',100,'quantity',1,'line_total',100,'requires_booking',false));
  receipt:=public.checkout_transaction_core(basket,array[item],actor::text,actor::text,'mock_card',100,10,90,(select code from public.vouchers where id=v),lines,actor,null,'{}');
  if (select reserved_uses from public.vouchers where id=v) <> 1 then raise exception 'missing hold'; end if;
  if (select count(*) from app_private.platform_subsidies where voucher_id=v and line_discounts <> '{}') <> 1 then raise exception 'allocation missing'; end if;
  perform public.checkout_transaction_core(basket,array[item],actor::text,actor::text,'mock_card',100,10,90,(select code from public.vouchers where id=v),lines,actor,null,'{}');
  if (select reserved_uses from public.vouchers where id=v) <> 1 then raise exception 'duplicate hold'; end if;
  perform public.finalize_checkout((receipt->>'checkout_session_id')::uuid,'failed');
  if (select reserved_uses from public.vouchers where id=v) <> 0 then raise exception 'stale hold'; end if;
  if (select reserved from public.inventory where variant_id=choice and outlet_id=branch) <> 0 then raise exception 'stale inventory'; end if;
  receipt:=public.checkout_transaction_core(basket,array[item],choice::text,choice::text,'mock_card',100,10,90,(select code from public.vouchers where id=v),lines,actor,null,'{}');
  update public.payments set is_live=false where order_id=(receipt->>'order_id')::uuid;
  perform public.finalize_checkout((receipt->>'checkout_session_id')::uuid,'succeeded','mock-qa-'||actor::text,'qa-'||actor::text);
  if (select uses_count from public.vouchers where id=v) <> 1 then raise exception 'voucher_not_consumed'; end if;
  if (select sum(gross_sen) from public.order_settlements where order_id=(receipt->>'order_id')::uuid) is distinct from 10000::numeric then raise exception 'wrong gross after checkout'; end if;
end $test$;
rollback;
