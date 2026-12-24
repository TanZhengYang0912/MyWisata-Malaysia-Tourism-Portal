-- Run as a single transaction against an approved QA target. Everything is rolled back.
-- Two vendors share an order and only the first one issued the voucher.
begin;
do $test$
declare actor uuid := gen_random_uuid(); o uuid; issuer uuid; other uuid; north uuid; south uuid; elsewhere uuid;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data,raw_app_meta_data,created_at,updated_at)
    values(actor,actor::text||'@example.invalid',now(),'{}','{}',now(),now());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
  insert into public.vendors(owner_id,name,slug,status) values(actor,'QA issuer','a'||actor::text,'approved') returning id into issuer;
  insert into public.vendors(owner_id,name,slug,status) values(actor,'QA other','b'||actor::text,'approved') returning id into other;
  insert into public.outlets(vendor_id,name,slug) values(issuer,'North','n'||actor::text) returning id into north;
  insert into public.outlets(vendor_id,name,slug) values(issuer,'South','s'||actor::text) returning id into south;
  insert into public.outlets(vendor_id,name,slug) values(other,'Else','e'||actor::text) returning id into elsewhere;
  insert into public.vouchers(vendor_id,outlet_id,name,code,voucher_type,discount_value,is_active)
    values(issuer,north,'QA rollback only','QA-'||actor::text,'percent',10,true);
  insert into public.orders(user_id,status,subtotal,discount_amount,total_amount,voucher_code)
    values(actor,'draft',100,3.33,96.67,'QA-'||actor::text) returning id into o;
  insert into public.order_items(order_id,vendor_id,outlet_id,product_name,unit_price,line_total) values
    (o,issuer,north,'N1',11.11,11.11),(o,issuer,north,'N2',22.22,22.22),(o,issuer,south,'S',26.67,26.67),(o,other,elsewhere,'E',40,40);
  insert into public.payments(order_id,method,amount,status,is_live) values(o,'mock_card',96.67,'succeeded',false);
  update public.orders set status='paid' where id=o;

  if (select gross_sen from public.order_settlements where order_id=o and vendor_id=other) <> 4000 then raise exception 'other vendor paid for the voucher'; end if;
  if (select gross_sen from public.order_settlements where order_id=o and vendor_id=issuer) <> 5667 then raise exception 'issuer did not fund its voucher'; end if;
  if (select sum((s.line_gross_sen->>i.id::text)::bigint) from public.order_items i join public.order_settlements s on s.order_id=i.order_id and s.vendor_id=i.vendor_id
       where i.order_id=o and i.outlet_id=south) <> 2667 then raise exception 'voucher reached an outlet it does not cover'; end if;
  if exists (select 1 from public.order_settlements s where s.order_id=o
       and s.gross_sen <> (select sum(value::bigint) from jsonb_each_text(s.line_gross_sen))) then raise exception 'lines do not add up'; end if;
end $test$;
rollback;
