import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { asRole, withOwnedFlowDb } from './owned-flow-db.mjs';

const cartMigration = await readFile('supabase/migrations/20261216001500_harden_cart_checkout_and_toyyibpay_recovery.sql', 'utf8');
const cartFunctionStart = cartMigration.indexOf('CREATE OR REPLACE FUNCTION app_private.upsert_cart_item_core(');
const guestCartFunctionStart = cartMigration.indexOf('CREATE OR REPLACE FUNCTION public.upsert_guest_cart_item(');
assert.ok(cartFunctionStart >= 0 && guestCartFunctionStart > cartFunctionStart, 'existing atomic cart upsert functions are present');
const cartFunctions = cartMigration.slice(cartFunctionStart, guestCartFunctionStart);
const idempotencyMigration = await readFile('supabase/migrations/20261217042547_trip_checkout_cart_add_idempotency.sql', 'utf8');
const aclHardeningMigration = await readFile('supabase/migrations/20261218035100_harden_public_rpc_permissions.sql', 'utf8');
const publicRecommendationMigration = await readFile('supabase/migrations/20261218060300_public_recommendation_projection_invoker.sql', 'utf8');

await withOwnedFlowDb(async ({ db, connect }) => {
  await db.query(`
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.carts(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid UNIQUE,
      guest_subject_id uuid UNIQUE
    );
    CREATE TABLE public.cart_items(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      cart_id uuid NOT NULL REFERENCES public.carts(id) ON DELETE CASCADE,
      variant_id uuid,
      slot_id uuid,
      outlet_id uuid,
      quantity integer NOT NULL,
      nights integer NOT NULL DEFAULT 1,
      unit_price numeric NOT NULL DEFAULT 0,
      stay_details jsonb,
      last_added_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE FUNCTION app_private.lock_checkout_owner(p_user_id uuid, p_guest_subject_id uuid)
    RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
  `);
  await db.query(cartFunctions);
  await db.query(idempotencyMigration);

  const legacyAccessBeforeCutover = await db.query(
    "SELECT has_function_privilege('authenticated', 'public.upsert_authenticated_cart_item(uuid, uuid, uuid, integer, integer, numeric, jsonb)', 'EXECUTE') AS can_execute",
  );
  assert.equal(legacyAccessBeforeCutover.rows[0].can_execute, true, 'the legacy route remains usable before application cutover');

  await db.query(`
    CREATE FUNCTION public.admin_recommendation_facets(uuid,text,text,uuid)
    RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
    CREATE FUNCTION public.purge_expired_closed_accounts(integer)
    RETURNS integer LANGUAGE sql AS $$ SELECT 0 $$;
    CREATE FUNCTION public.record_profile_bio_violation(uuid)
    RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
    CREATE FUNCTION public.save_moderated_profile_bio(uuid,text)
    RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
    CREATE TABLE public.categories(
      id uuid PRIMARY KEY,
      name text NOT NULL,
      is_active boolean NOT NULL DEFAULT true
    );
    ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
    CREATE POLICY categories_public_read ON public.categories
      FOR SELECT TO PUBLIC USING (is_active = true);
    GRANT SELECT (id, name) ON public.categories TO anon;
    GRANT SELECT ON public.categories TO authenticated, service_role;

    CREATE TABLE public.vendor_recommendations(
      id uuid PRIMARY KEY,
      recommender_id uuid NOT NULL,
      vendor_name text NOT NULL,
      description text NOT NULL,
      why_recommend text NOT NULL,
      category_id uuid REFERENCES public.categories(id),
      state text,
      status text NOT NULL,
      resolved_place_id uuid,
      converted_vendor_id uuid,
      contact_phone text,
      contact_email text,
      formatted_address text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE public.vendor_recommendations ENABLE ROW LEVEL SECURITY;
    CREATE POLICY vendor_rec_read ON public.vendor_recommendations
      FOR SELECT TO authenticated USING (recommender_id = (SELECT auth.uid()));
    GRANT SELECT ON public.vendor_recommendations TO authenticated, service_role;
    CREATE VIEW public.public_vendor_recommendations WITH (security_barrier = true) AS
      SELECT vr.id, vr.recommender_id, vr.vendor_name, vr.description, vr.why_recommend,
        vr.category_id, c.name AS category_name, vr.state, vr.status,
        vr.resolved_place_id, vr.converted_vendor_id, vr.created_at
      FROM public.vendor_recommendations vr
      LEFT JOIN public.categories c ON c.id = vr.category_id
      WHERE vr.status IN ('approved', 'converted');
    GRANT SELECT ON public.public_vendor_recommendations TO anon, authenticated, service_role;
  `);
  await db.query(aclHardeningMigration);

  for (const functionSignature of [
    'public.upsert_authenticated_cart_item(uuid, uuid, uuid, integer, integer, numeric, jsonb)',
  ]) {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const result = await db.query('SELECT has_function_privilege($1, $2, \'EXECUTE\') AS can_execute', [role, functionSignature]);
      assert.equal(result.rows[0].can_execute, false, `${role} cannot execute the legacy cart RPC after cutover`);
    }
  }

  for (const [functionSignature, allowedRoles] of [
    ['public.admin_recommendation_facets(uuid, text, text, uuid)', ['authenticated', 'service_role']],
    ['public.purge_expired_closed_accounts(integer)', ['service_role']],
    ['public.record_profile_bio_violation(uuid)', ['service_role']],
    ['public.save_moderated_profile_bio(uuid, text)', ['service_role']],
  ]) {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const result = await db.query('SELECT has_function_privilege($1, $2, \'EXECUTE\') AS can_execute', [role, functionSignature]);
      assert.equal(result.rows[0].can_execute, allowedRoles.includes(role), `${role} execute grant for ${functionSignature}`);
    }
  }

  for (const role of ['anon', 'authenticated', 'service_role']) {
    const result = await db.query(`
      SELECT
        has_table_privilege($1, 'public.public_vendor_recommendations', 'SELECT') AS can_select,
        has_table_privilege($1, 'public.public_vendor_recommendations', 'INSERT') AS can_insert,
        has_table_privilege($1, 'public.public_vendor_recommendations', 'UPDATE') AS can_update,
        has_table_privilege($1, 'public.public_vendor_recommendations', 'DELETE') AS can_delete
    `, [role]);
    assert.deepEqual(result.rows[0], { can_select: true, can_insert: false, can_update: false, can_delete: false }, `${role} recommendation view grants`);
  }

  const recommendationOwnerId = randomUUID();
  const otherRecommendationOwnerId = randomUUID();
  const categoryId = randomUUID();
  const approvedRecommendationId = randomUUID();
  const convertedRecommendationId = randomUUID();
  const pendingRecommendationId = randomUUID();
  await db.query('INSERT INTO public.categories(id, name) VALUES ($1, $2)', [categoryId, 'Test category']);
  await db.query(`
    INSERT INTO public.vendor_recommendations(
      id, recommender_id, vendor_name, description, why_recommend, category_id,
      state, status, contact_phone, contact_email, formatted_address
    ) VALUES
      ($1, $2, 'Approved place', 'private approved text', 'private approved reason', $5, 'Selangor', 'approved', '0123456789', 'private@example.test', 'Private address'),
      ($3, $4, 'Converted place', 'private converted text', 'private converted reason', $5, 'Selangor', 'converted', '0123456788', 'private2@example.test', 'Private address 2'),
      ($6, $2, 'Pending place', 'owner private text', 'owner private reason', $5, 'Selangor', 'pending', '0123456787', 'owner@example.test', 'Owner address')
  `, [approvedRecommendationId, recommendationOwnerId, convertedRecommendationId, otherRecommendationOwnerId, categoryId, pendingRecommendationId]);
  await db.query(publicRecommendationMigration);

  const outputColumns = await db.query(`
    SELECT array_agg(column_name ORDER BY ordinal_position) AS columns
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'public_vendor_recommendations'
  `);
  assert.deepEqual(outputColumns.rows[0].columns, [
    'id', 'recommender_id', 'vendor_name', 'category_name', 'state', 'status', 'created_at',
  ], 'the public view contains only card metadata');
  const viewOptions = await db.query(`
    SELECT reloptions FROM pg_class WHERE oid = 'public.public_vendor_recommendations'::regclass
  `);
  assert.deepEqual(new Set(viewOptions.rows[0].reloptions), new Set(['security_barrier=true', 'security_invoker=true']));
  const anonymousPolicy = await db.query(`
    SELECT roles, cmd, qual FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'vendor_recommendations'
      AND policyname = 'vendor_rec_public_approved_read'
  `);
  assert.deepEqual(anonymousPolicy.rows[0], {
    roles: ['anon'],
    cmd: 'SELECT',
    qual: "(status = ANY (ARRAY['approved'::text, 'converted'::text]))",
  }, 'anonymous rows are limited to approved and converted records');

  const anonRecommendationClient = await connect();
  await asRole(anonRecommendationClient, 'anon');
  const publicCards = await anonRecommendationClient.query(`
    SELECT vendor_name, category_name, status
    FROM public.public_vendor_recommendations
    ORDER BY vendor_name
  `);
  assert.deepEqual(publicCards.rows.map((row) => row.status), ['approved', 'converted']);
  assert.ok(publicCards.rows.every((row) => row.category_name === 'Test category'));
  const publicBaseRows = await anonRecommendationClient.query(`
    SELECT id, vendor_name, status
    FROM public.vendor_recommendations
    ORDER BY vendor_name
  `);
  assert.equal(publicBaseRows.rowCount, 2, 'the anonymous base-table policy hides pending recommendations');
  await assert.rejects(
    anonRecommendationClient.query('SELECT description FROM public.vendor_recommendations'),
    /permission denied/i,
    'anonymous callers cannot read free-form recommendation text directly from the base table',
  );
  const anonymousColumnGrants = await db.query(`
    SELECT
      has_column_privilege('anon', 'public.vendor_recommendations', 'vendor_name', 'SELECT') AS can_read_vendor_name,
      has_column_privilege('anon', 'public.vendor_recommendations', 'description', 'SELECT') AS can_read_description,
      has_column_privilege('anon', 'public.vendor_recommendations', 'contact_email', 'SELECT') AS can_read_contact_email
  `);
  assert.deepEqual(anonymousColumnGrants.rows[0], {
    can_read_vendor_name: true,
    can_read_description: false,
    can_read_contact_email: false,
  });

  const ownerRecommendationClient = await connect();
  await asRole(ownerRecommendationClient, 'authenticated', recommendationOwnerId);
  const ownerPrivateRow = await ownerRecommendationClient.query(
    'SELECT description, contact_email FROM public.vendor_recommendations WHERE id = $1',
    [pendingRecommendationId],
  );
  assert.equal(ownerPrivateRow.rows[0].description, 'owner private text', 'owners retain their private recommendation details');
  const nonOwnerRows = await ownerRecommendationClient.query(
    'SELECT id FROM public.vendor_recommendations WHERE recommender_id = $1',
    [otherRecommendationOwnerId],
  );
  assert.equal(nonOwnerRows.rowCount, 0, 'authenticated users cannot read another owner’s recommendation rows');

  const userId = randomUUID();
  const variantId = randomUUID();
  const outletId = randomUUID();
  const requestId = randomUUID();
  await db.query('INSERT INTO auth.users(id) VALUES ($1)', [userId]);

  const first = await connect();
  const second = await connect();
  await asRole(first, 'authenticated', userId);
  await asRole(second, 'authenticated', userId);
  const add = (client, requestKey = requestId, qty = 1) => client.query(
    `SELECT public.add_trip_checkout_cart_item($1,$2,$3,NULL,$4,$5,1,25,NULL) AS cart_item_id`,
    [userId, requestKey, variantId, outletId, qty],
  ).then((result) => result.rows[0].cart_item_id);

  const [firstId, concurrentId] = await Promise.all([add(first), add(second)]);
  assert.equal(firstId, concurrentId, 'same-key calls return the same cart line');
  assert.equal((await db.query('SELECT quantity FROM public.cart_items WHERE id=$1', [firstId])).rows[0].quantity, 1, 'same-key calls increment once');
  await assert.rejects(add(first, requestId, 2), /idempotency_key_reused/, 'the database rejects a changed payload under the same key');

  const nextRequestId = randomUUID();
  await add(first, nextRequestId);
  assert.equal((await db.query('SELECT quantity FROM public.cart_items WHERE id=$1', [firstId])).rows[0].quantity, 2, 'a new request key preserves additive cart behavior');

  const authenticated = await connect();
  await asRole(authenticated, 'authenticated', userId);
  await assert.rejects(
    authenticated.query('SELECT public.add_trip_checkout_cart_item($1,$2,$3,NULL,$4,1,1,25,NULL)', [userId, randomUUID(), variantId, outletId]),
    /permission denied/,
    'authenticated users cannot bypass the price-validating API through the service RPC',
  );
  await assert.rejects(
    authenticated.query('SELECT public.upsert_authenticated_cart_item($1,NULL,$2,1,1,0.01,NULL)', [variantId, outletId]),
    /permission denied/,
    'the former authenticated write RPC cannot bypass the price-validating API',
  );

  const anonymous = await connect();
  await asRole(anonymous, 'anon');
  await assert.rejects(
    anonymous.query('SELECT public.add_trip_checkout_cart_item($1,$2,$3,NULL,$4,1,1,25,NULL)', [userId, randomUUID(), variantId, outletId]),
    /permission denied/,
    'anon cannot call the idempotent cart RPC',
  );

  await db.query(`
    INSERT INTO app_private.trip_checkout_cart_add_receipts (user_id, request_id, request_hash, cart_item_id, created_at)
    SELECT $1, gen_random_uuid(), repeat('e', 64), gen_random_uuid(), now() - interval '91 days'
    FROM generate_series(1, 105)
  `, [userId]);
  const service = await connect();
  await asRole(service, 'service_role');
  const purged = await service.query('SELECT public.purge_expired_trip_checkout_cart_adds($1) AS count', [500]);
  assert.equal(purged.rows[0].count, 100, 'purge caps one run at 100 even when the caller requests more');
  assert.equal((await db.query("SELECT count(*)::int AS count FROM app_private.trip_checkout_cart_add_receipts WHERE created_at < now() - interval '90 days'")).rows[0].count, 5, 'remaining receipts are available to the next bounded pass');

  console.log('PASS cart add idempotency, ACL cutover, invoker recommendation projection, anonymous privacy boundary, owner RLS, and bounded receipt cleanup');
});
