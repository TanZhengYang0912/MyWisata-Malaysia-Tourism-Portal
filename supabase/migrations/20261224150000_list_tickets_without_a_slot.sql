-- Walk-in admission tickets have no booking slot (20261108082307). The status counts included
-- them but the list joined on the slot, so staff saw "Confirmed 1" above an empty list.
-- They have no date, so a date filter still leaves them out.
CREATE OR REPLACE FUNCTION public.vendor_booking_page(p_vendor uuid, p_outlets uuid[], p_query text, p_status text, p_page integer, p_size integer, p_from timestamp with time zone, p_to timestamp with time zone, p_product uuid, p_booking uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with scoped as materialized (
    select b.id,b.status,b.created_at,b.customer_id,b.slot_id,i.product_id,i.product_name,b.display_id
    from public.bookings b join public.order_items i on i.id=b.order_item_id
    where i.vendor_id=p_vendor and i.outlet_id=any(p_outlets)
  ), filtered as (
    select s.id,s.created_at from scoped s left join public.booking_slots bs on bs.id=s.slot_id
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
$function$;

REVOKE ALL ON FUNCTION public.vendor_booking_page(uuid, uuid[], text, text, integer, integer, timestamp with time zone, timestamp with time zone, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vendor_booking_page(uuid, uuid[], text, text, integer, integer, timestamp with time zone, timestamp with time zone, uuid, uuid) TO service_role;
