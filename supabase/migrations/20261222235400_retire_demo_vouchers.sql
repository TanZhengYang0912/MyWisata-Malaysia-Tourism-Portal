-- Stable IDs from buildVendorCustomerDemoPlan. Unknown authorship alone is insufficient.
do $$
declare
  changed integer;
begin
  update public.vouchers set is_active = false, is_claimable = false
  where id = md5('vendor-customer-demo:' || vendor_id || ':voucher')::uuid
    and created_by is null and name = 'Local explorer welcome offer'
    and code like 'EXPLORE-%' and discount_value = 10 and max_uses = 500
    and outlet_id is null and product_id is null
    and (is_active or is_claimable);
  get diagnostics changed = row_count;
  if changed > 176 then raise exception 'unexpected demo voucher count'; end if;
end $$;
