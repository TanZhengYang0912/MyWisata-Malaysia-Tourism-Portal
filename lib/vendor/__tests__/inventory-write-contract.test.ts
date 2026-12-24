import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const migration = read('supabase/migrations/20261222234500_vendor_transaction_integrity.sql');
const productCreateRoute = read('app/api/vendors/[vendorId]/products/route.ts');
const productPatchRoute = read('app/api/vendors/[vendorId]/products/[productId]/route.ts');
const variantCreateRoute = read('app/api/vendors/[vendorId]/products/[productId]/variants/route.ts');
const variantPatchRoute = read('app/api/vendors/[vendorId]/products/[productId]/variants/[variantId]/route.ts');

describe('outlet-aware inventory write contract', () => {
  it('writes the product default inventory row with its outlet identity', () => {
    expect(productCreateRoute).toContain('outlet_id: body.outletId');
  });

  it('inserts or updates edited product inventory on the composite variant and outlet identity', () => {
    expect(productPatchRoute).toMatch(/from\('inventory'\)\.insert\(\{\s*variant_id:\s*inventoryVariant!\.id,\s*outlet_id:\s*productOutlet\.id/);
    expect(productPatchRoute).toContain(".eq('variant_id', inventoryVariant!.id).eq('outlet_id', productOutlet.id)");
  });

  it('writes newly created variant inventory with its scoped outlet', () => {
    expect(variantCreateRoute).toContain('p_outlet: productOutlet.id');
    expect(migration).toContain('values(item.id,p_outlet,qty,0)');
  });

  it('guards edited variant inventory against concurrent checkout reservations on the composite variant and outlet identity', () => {
    expect(variantPatchRoute).toContain('write_vendor_variant_atomic');
    expect(migration).toContain('variant_id=p_variant and outlet_id=p_outlet for update');
    expect(migration).toContain('coalesce(stock.reserved,0)>qty');
    expect(migration).toContain("p_body ? 'expectedUpdatedAt'");
    expect(migration).toContain("p_body ? 'expectedReserved'");
    expect(variantPatchRoute).toContain("INVENTORY_CONFLICT");
    expect(variantPatchRoute).toContain('409');
  });
});
