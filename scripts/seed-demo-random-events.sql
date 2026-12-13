-- Random demo events: 8 approved campaigns (slugs demo-random-*) with 1 to 3 stops each,
-- stalls picked at random from approved shop vendors (same state first) and stall items
-- copied from each vendor's own catalogue (name, price, cover) as event-only items, so no
-- booking flow is involved. Stop dates are random around today (Asia/Kuala_Lumpur): the
-- first stop of events 1 to 4 is open today, the rest start within the next 8 weeks.
-- Posters live in event-posters/demo-events/event-14..21-*-poster.webp (generated photos).
-- Remove with scripts/remove-demo-random-events.sql.
--
-- Same as scripts/seed-demo-popup-events.sql: event guards only let a passkey-verified admin
-- approve stalls, so this skips triggers (and FK checks) for its own transaction and checks
-- every reference at the end.

BEGIN;
SET LOCAL session_replication_role = replica;

DO $$
DECLARE
  admin_id CONSTANT uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  storage_base CONSTANT text := 'https://ncdlaehknicabzjqskvk.supabase.co/storage/v1/object/public/product-images/';
  events_base CONSTANT text := 'https://ncdlaehknicabzjqskvk.supabase.co/storage/v1/object/public/event-posters/demo-events/';
  today date := (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date;
  ev record; stop record; v record; item record;
  v_campaign uuid; v_loc uuid; v_reg uuid;
  v_start date; v_end date; v_first_start date; v_last_end date;
  v_stop_no int; v_stall_no int; v_stalls int; v_items int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = admin_id) THEN RAISE EXCEPTION 'demo admin missing'; END IF;
  IF EXISTS (SELECT 1 FROM public.promotion_campaigns WHERE slug LIKE 'demo-random-%') THEN
    RAISE EXCEPTION 'random demo events already exist; run scripts/remove-demo-random-events.sql first';
  END IF;

  FOR ev IN SELECT * FROM (VALUES
    -- no, slug, title, summary, description, poster file, opens, closes
    (1, 'demo-random-penang-hawker-night', 'Penang Hawker Night Trail',
     'Char kway teow, laksa and cendol from Penang hawkers, two nights a week along the island.',
     'Penang Hawker Night Trail brings hawker favourites and local makers to Gurney Drive, then moves into the heritage lanes of George Town. Every stop has its own line-up.',
     'event-18-penang-hawker-night-poster.webp', '17:00'::time, '23:00'::time),
    (2, 'demo-random-kk-sunday-makers', 'Kota Kinabalu Sunday Makers Fair',
     'Sabah crafts, highland coffee and seaside snacks on Gaya Street every Sunday morning.',
     'The Sunday Makers Fair fills Gaya Street with Sabah makers: beadwork, Tenom coffee, dried seafood and island snacks, plus a weekend stop at the waterfront.',
     'event-16-kk-sunday-makers-poster.webp', '07:00', '13:00'),
    (3, 'demo-random-kuching-craft-week', 'Kuching Waterfront Craft Week',
     'Pua kumbu weaving, Sarawak layer cake and kolo mee by the Sarawak River.',
     'Craft Week sets up along the Kuching Waterfront with weavers, bead makers and Sarawak food stalls. Come in the evening for the river lights.',
     'event-17-kuching-craft-week-poster.webp', '10:00', '22:00'),
    (4, 'demo-random-ipoh-kopitiam-festival', 'Ipoh Kopitiam Festival',
     'White coffee, egg tarts and old town snacks across Ipoh, with a stop in the Kinta Valley.',
     'The Kopitiam Festival celebrates Ipoh coffee culture with roasters, bakers and hawkers in the old town, then heads out to Batu Gajah for a weekend.',
     'event-15-ipoh-kopitiam-poster.webp', '08:00', '18:00'),
    (5, 'demo-random-east-coast-batik-fair', 'East Coast Batik & Keropok Fair',
     'Hand-drawn batik, keropok lekor and songket from Terengganu and Kelantan makers.',
     'The fair starts beside Pasar Payang in Kuala Terengganu and moves north to Kota Bharu. Watch batik being drawn and try keropok fresh from the fryer.',
     'event-19-east-coast-batik-poster.webp', '09:00', '19:00'),
    (6, 'demo-random-selangor-night-bazaar', 'Selangor Night Bazaar Series',
     'A rotating night bazaar with street food, local brands and live buskers around the Klang Valley.',
     'The Night Bazaar Series pops up in a different Selangor town each stop: Shah Alam, Petaling Jaya and Klang. Expect street food, local labels and buskers.',
     'event-20-selangor-night-bazaar-poster.webp', '18:00', '23:30'),
    (7, 'demo-random-highland-harvest', 'Highland Harvest Market',
     'Strawberries, tea and highland vegetables straight from Cameron Highlands farms.',
     'Highland Harvest Market gathers Cameron Highlands growers in Brinchang, then brings the harvest down to Bentong for a durian and ginger weekend.',
     'event-14-highland-harvest-poster.webp', '08:00', '17:00'),
    (8, 'demo-random-langkawi-sunset-market', 'Langkawi Sunset Market',
     'Island crafts, grilled seafood and sunset views on Pantai Cenang, with a mainland stop in Alor Setar.',
     'Langkawi Sunset Market sets up on Pantai Cenang as the sun goes down, then crosses to Alor Setar for a final weekend of Kedah food and crafts.',
     'event-21-langkawi-sunset-poster.webp', '16:00', '23:00')
  ) AS e(no, slug, title, summary, description, poster, opens, closes)
  LOOP
    INSERT INTO public.promotion_campaigns (slug, title, summary, description, starts_at, ends_at, status, created_by, updated_by, approved_by, approved_at, poster_url, operating_hours)
    VALUES (ev.slug, ev.title, ev.summary, ev.description, now(), now() + interval '1 day', 'approved', admin_id, admin_id, admin_id, now(),
      events_base || ev.poster, 'Daily, ' || to_char(date '2000-01-01' + ev.opens, 'FMHH12:MI AM') || ' – ' || to_char(date '2000-01-01' + ev.closes, 'FMHH12:MI AM'))
    RETURNING id INTO v_campaign;

    v_stop_no := 0; v_first_start := NULL; v_last_end := NULL;
    FOR stop IN SELECT * FROM (VALUES
      (1, 1, 'Gurney Drive Hawker Strip', 'Persiaran Gurney, 10250 George Town, Penang', 5.4378, 100.3098, 'Penang'),
      (1, 2, 'Armenian Street, George Town', 'Lebuh Armenian, 10200 George Town, Penang', 5.4150, 100.3375, 'Penang'),
      (2, 1, 'Gaya Street, Kota Kinabalu', 'Jalan Gaya, 88000 Kota Kinabalu, Sabah', 5.9840, 116.0760, 'Sabah'),
      (2, 2, 'KK Waterfront', 'Jalan Tun Fuad Stephens, 88000 Kota Kinabalu, Sabah', 5.9790, 116.0700, 'Sabah'),
      (3, 1, 'Kuching Waterfront', 'Jalan Main Bazaar, 93000 Kuching, Sarawak', 1.5586, 110.3444, 'Sarawak'),
      (4, 1, 'Concubine Lane, Ipoh', 'Lorong Panglima, 30000 Ipoh, Perak', 4.5966, 101.0790, 'Perak'),
      (4, 2, 'Batu Gajah Town Square', 'Jalan Pejabat, 31000 Batu Gajah, Perak', 4.4690, 101.0410, 'Perak'),
      (5, 1, 'Pasar Payang, Kuala Terengganu', 'Jalan Sultan Zainal Abidin, 20000 Kuala Terengganu, Terengganu', 5.3302, 103.1408, 'Terengganu'),
      (5, 2, 'Siti Khadijah Market, Kota Bharu', 'Jalan Hilir Pasar, 15000 Kota Bharu, Kelantan', 6.1300, 102.2386, 'Kelantan'),
      (6, 1, 'Shah Alam Seksyen 13', 'Jalan Kontraktor U1/14, 40150 Shah Alam, Selangor', 3.0738, 101.5183, 'Selangor'),
      (6, 2, 'SS2 Petaling Jaya', 'Jalan SS 2/30, 47300 Petaling Jaya, Selangor', 3.1186, 101.6236, 'Selangor'),
      (6, 3, 'Klang Little India', 'Jalan Tengku Kelana, 41000 Klang, Selangor', 3.0430, 101.4460, 'Selangor'),
      (7, 1, 'Brinchang Town, Cameron Highlands', 'Jalan Besar, 39100 Brinchang, Pahang', 4.4930, 101.3880, 'Pahang'),
      (7, 2, 'Bentong Town Square', 'Jalan Ah Peng, 28700 Bentong, Pahang', 3.5226, 101.9087, 'Pahang'),
      (8, 1, 'Pantai Cenang, Langkawi', 'Jalan Pantai Cenang, 07000 Langkawi, Kedah', 6.2919, 99.7270, 'Kedah'),
      (8, 2, 'Pekan Rabu, Alor Setar', 'Jalan Tunku Ibrahim, 05000 Alor Setar, Kedah', 6.1210, 100.3670, 'Kedah')
    ) AS s(ev_no, stop_no, name, address, lat, lng, state)
    WHERE s.ev_no = ev.no ORDER BY s.stop_no
    LOOP
      v_stop_no := v_stop_no + 1;
      -- Random dates: events 1 to 4 open today at their first stop; later stops follow on.
      IF v_stop_no = 1 THEN
        v_start := CASE WHEN ev.no <= 4 THEN today - (1 + floor(random() * 6))::int
                        ELSE today + (3 + floor(random() * 40))::int END;
      ELSE
        v_start := v_last_end + (2 + floor(random() * 10))::int;
      END IF;
      v_end := v_start + (2 + floor(random() * 12))::int;
      v_first_start := coalesce(v_first_start, v_start);
      v_last_end := v_end;

      INSERT INTO public.promotion_campaign_locations (campaign_id, name, address, lat, lng, starts_on, ends_on, opens_at, closes_at, max_stalls)
      VALUES (v_campaign, stop.name, stop.address, stop.lat, stop.lng, v_start, v_end, ev.opens, ev.closes, 20)
      RETURNING id INTO v_loc;

      -- 2 to 5 stalls: approved shop vendors with an owner and covered products, same state first.
      v_stalls := 2 + floor(random() * 4)::int;
      v_stall_no := 0;
      FOR v IN
        SELECT ve.id AS vendor_id, ve.name,
               (SELECT ur.user_id FROM public.user_roles ur JOIN public.roles ro ON ro.id = ur.role_id AND ro.name = 'vendor_owner'
                 WHERE ur.vendor_id = ve.id LIMIT 1) AS owner_id
          FROM public.vendors ve
         WHERE ve.status = 'approved' AND ve.kind = 'shop'
           AND EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles ro ON ro.id = ur.role_id AND ro.name = 'vendor_owner' WHERE ur.vendor_id = ve.id)
           AND (SELECT count(*) FROM public.products p WHERE p.vendor_id = ve.id AND p.status = 'active' AND p.review_status = 'approved' AND p.cover_url IS NOT NULL) >= 2
         ORDER BY EXISTS (SELECT 1 FROM public.outlets o WHERE o.vendor_id = ve.id AND o.state = stop.state) DESC, random()
         LIMIT v_stalls
      LOOP
        v_stall_no := v_stall_no + 1;
        v_items := 2 + floor(random() * 2)::int;

        INSERT INTO public.promotion_campaign_vendors (campaign_id, event_location_id, vendor_id, submitted_by, stall_number, stall_description, stall_poster_url, status, reviewer_id, reviewed_at)
        SELECT v_campaign, v_loc, v.vendor_id, v.owner_id, chr(64 + v_stop_no) || lpad(v_stall_no::text, 2, '0'),
               v.name || ' at ' || ev.title || ', ' || stop.name || '.',
               CASE WHEN p.cover_url ~ '^https?://' THEN p.cover_url
                    WHEN p.cover_url LIKE '%/%' THEN storage_base || ltrim(regexp_replace(p.cover_url, '^/assets/customer/products/', 'products/'), '/')
                    ELSE storage_base || 'products/' || p.cover_url END,
               'approved', admin_id, now()
          FROM public.products p
         WHERE p.vendor_id = v.vendor_id AND p.status = 'active' AND p.review_status = 'approved' AND p.cover_url IS NOT NULL
         ORDER BY random() LIMIT 1
        RETURNING id INTO v_reg;

        -- Event-only items copied from the vendor's catalogue (no product_id, so no booking flow).
        INSERT INTO public.promotion_campaign_vendor_products (registration_id, product_id, name, price, image_url, position, item_kind, daily_quantity)
        SELECT v_reg, NULL, left(x.name, 120), x.base_price,
               CASE WHEN x.cover_url ~ '^https?://' THEN x.cover_url
                    WHEN x.cover_url LIKE '%/%' THEN storage_base || ltrim(regexp_replace(x.cover_url, '^/assets/customer/products/', 'products/'), '/')
                    ELSE storage_base || 'products/' || x.cover_url END,
               (row_number() OVER ()) - 1,
               CASE WHEN x.product_type IN ('activity', 'experience', 'service') THEN 'service' ELSE 'product' END,
               10 + floor(random() * 31)::int
          FROM (SELECT p.name, p.base_price, p.cover_url, p.product_type
                  FROM public.products p
                 WHERE p.vendor_id = v.vendor_id AND p.status = 'active' AND p.review_status = 'approved'
                   AND p.cover_url IS NOT NULL AND char_length(btrim(p.name)) >= 2 AND p.base_price IS NOT NULL
                 ORDER BY random() LIMIT v_items) x;

        INSERT INTO public.promotion_campaign_pickup_slots (registration_id, slot_date, starts_at, ends_at, capacity)
        VALUES (v_reg, NULL, ev.opens, ev.opens + interval '2 hours', 20);
      END LOOP;
    END LOOP;

    UPDATE public.promotion_campaigns
       SET starts_at = (v_first_start + ev.opens) AT TIME ZONE 'Asia/Kuala_Lumpur',
           ends_at = (v_last_end + ev.closes) AT TIME ZONE 'Asia/Kuala_Lumpur'
     WHERE id = v_campaign;
  END LOOP;
END $$;

-- Integrity check (FK checks were skipped above): every row must point at real rows.
DO $$
DECLARE broken integer;
BEGIN
  SELECT count(*) INTO broken FROM public.promotion_campaign_vendors r
    JOIN public.promotion_campaigns c ON c.id = r.campaign_id AND c.slug LIKE 'demo-random-%'
   WHERE NOT EXISTS (SELECT 1 FROM public.promotion_campaign_locations l WHERE l.id = r.event_location_id AND l.campaign_id = r.campaign_id)
      OR NOT EXISTS (SELECT 1 FROM public.vendors v WHERE v.id = r.vendor_id)
      OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = r.submitted_by)
      OR NOT EXISTS (SELECT 1 FROM public.promotion_campaign_vendor_products p WHERE p.registration_id = r.id);
  IF broken > 0 THEN RAISE EXCEPTION 'random demo seed integrity check failed: % broken stall rows', broken; END IF;
END $$;

SELECT c.title, l.name AS location, l.starts_on, l.ends_on,
       (SELECT count(*) FROM public.promotion_campaign_vendors r WHERE r.event_location_id = l.id) AS stalls
  FROM public.promotion_campaigns c
  JOIN public.promotion_campaign_locations l ON l.campaign_id = c.id
 WHERE c.slug LIKE 'demo-random-%'
 ORDER BY c.slug, l.starts_on;

COMMIT;
