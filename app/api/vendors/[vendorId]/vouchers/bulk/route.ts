import { resolveVoucherModerationState } from '@/lib/vendor/moderation-policy';
import { apiFail, apiOk } from '@/lib/validation/schemas';
import { voucherCreateSchema } from '@/lib/validation/vendor-schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { allocateVoucherCodes, parseVoucherCsv } from '@/lib/vendor/voucher-csv';
import { isProductEligibleForVoucherOutlet } from '@/lib/vendor/voucher-scope';
import { revalidatePublicCatalogue } from '@/lib/cache/revalidate-catalogue';

interface Props { params: Promise<{ vendorId: string }> }

const MAX_BULK_VOUCHER_ROWS = 500;
const ID_CHUNK_SIZE = 100;

function chunkIds<T>(values: T[], size = ID_CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) {
    chunks.push(values.slice(i, i + size));
  }
  return chunks;
}

function csvDate(value: string | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, undefined, { requireApproved: true });
  if (!access.ok) return access.response;
  const managerOutletId = access.access.isOutletManager && access.access.outletIds.length === 1 ? access.access.outletIds[0] : null;
  if (access.access.isOutletManager && !managerOutletId) return apiFail('FORBIDDEN', 'Outlet managers must have exactly one assigned outlet to import vouchers.', 403);
  const body = await request.json().catch(() => ({})) as { csv?: unknown; codePrefix?: unknown };
  if (typeof body.csv !== 'string' || body.csv.trim().length < 10) return apiFail('INVALID_CSV', 'Upload a CSV with a header row and at least one voucher.', 400);
  const codePrefix = typeof body.codePrefix === 'string' ? body.codePrefix.trim().toUpperCase() : '';
  if (codePrefix && !/^[A-Z0-9]{2,20}$/.test(codePrefix)) return apiFail('INVALID_CODE_PREFIX', 'Code prefix must contain 2-20 letters or numbers.', 400);
  const rows = parseVoucherCsv(body.csv.trim());
  const headers = rows.shift()?.map((header) => header.toLowerCase()) || [];
  if (rows.length > MAX_BULK_VOUCHER_ROWS) {
    return apiFail('CSV_TOO_LARGE', `Bulk CSV imports are capped at ${MAX_BULK_VOUCHER_ROWS} vouchers per upload.`, 400);
  }
  const index = (name: string) => headers.indexOf(name);
  const parsedRows = rows.map((row, rowIndex) => {
    const voucherType = row[index('vouchertype')] || row[index('voucher_type')] || 'fixed';
    const discountValueRaw = row[index('discountvalue')] || row[index('discount_value')] || '';
    const discountValue = Number(discountValueRaw || 0);
    const code = row[index('code')]?.trim().toUpperCase() || '';
    const name = row[index('name')]?.trim() || '';
    const perCustomerLimit = row[index('percustomerlimit')] || row[index('per_customer_limit')];
    const redemptionMode = row[index('redemptionmode')] || row[index('redemption_mode')] || 'online';
    const outletId = row[index('outletid')] || row[index('outlet_id')] || null;
    const maxUsesRaw = row[index('maxuses')] || row[index('max_uses')];
    const maxUses = maxUsesRaw ? Number(maxUsesRaw) : null;
    const errors: string[] = [];
    if (!code && !codePrefix) errors.push('missing code (provide codePrefix to auto-generate)');
    if (code.length > 50) errors.push('code is longer than 50 characters');
    const minSpendRaw = row[index('minspend')] || row[index('min_spend')] || '';
    const minSpend = Number(minSpendRaw || 0);
    const productId = row[index('productid')] || row[index('product_id')] || null;
    const buyQuantity = Number(row[index('buyquantity')] || row[index('buy_quantity')] || 0) || null;
    const freeQuantity = Number(row[index('freequantity')] || row[index('free_quantity')] || 0) || null;
    const validFromRaw = row[index('validfrom')] || row[index('valid_from')];
    const validUntilRaw = row[index('validuntil')] || row[index('valid_until')];
    const validFrom = csvDate(validFromRaw);
    const validUntil = csvDate(validUntilRaw);
    const schemaResult = voucherCreateSchema.safeParse({
      code: code || 'AUTOCODE001',
      name,
      voucherType,
      discountValue: discountValueRaw ? Number(discountValueRaw) : undefined,
      minSpend,
      maxUses: maxUses ?? undefined,
      perCustomerLimit: perCustomerLimit ? Number(perCustomerLimit) : undefined,
      validFrom: validFrom ?? (validFromRaw ? validFromRaw : undefined),
      validUntil: validUntil ?? (validUntilRaw ? validUntilRaw : undefined),
      redemptionMode,
      isClaimable: true,
      outletId: outletId ?? undefined,
      productId: productId ?? undefined,
      buyQuantity: buyQuantity ?? undefined,
      freeQuantity: freeQuantity ?? undefined,
    });
    if (!schemaResult.success) {
      schemaResult.error.issues.forEach((issue) => {
        if (issue.path[0] === 'code' && code.length > 50) return;
        errors.push(issue.message);
      });
    }
    return {
      rowNumber: rowIndex + 2,
      errors,
      generated: !code && Boolean(codePrefix),
      record: { vendor_id: vendorId, created_by: access.access.userId, code, name, voucher_type: voucherType, discount_value: discountValue, min_spend: minSpend, max_uses: maxUses, per_customer_limit: perCustomerLimit ? Number(perCustomerLimit) : null, valid_from: validFrom, valid_until: validUntil, redemption_mode: redemptionMode, is_claimable: true, outlet_id: outletId, product_id: productId, buy_quantity: buyQuantity, free_quantity: freeQuantity, ...resolveVoucherModerationState({ isOutletManager: access.access.isOutletManager }) },
    };
  });

  const generatedRows = parsedRows.filter((item) => item.generated && item.errors.length === 0);
  const explicitCodes = [...new Set(parsedRows.filter((item) => !item.generated && item.record.code).map((item) => item.record.code))];
  const [explicitCodeChunks, prefixCodeResult] = await Promise.all([
    Promise.all(
      chunkIds(explicitCodes).map((chunk) =>
        access.access.serviceDb.from('vouchers').select('code').in('code', chunk),
      ),
    ),
    generatedRows.length && codePrefix
      ? access.access.serviceDb.from('vouchers').select('code').ilike('code', `${codePrefix}%`)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const existingCodesError = explicitCodeChunks.find((result) => result.error)?.error ?? prefixCodeResult.error;
  if (existingCodesError) return apiFail('DB_ERROR', 'Could not check existing voucher codes.', 500);
  const existingCodes = [
    ...explicitCodeChunks.flatMap((result) => result.data ?? []),
    ...(prefixCodeResult.data ?? []),
  ];
  const existingCodeSet = new Set(existingCodes.map((item) => item.code.toUpperCase()));
  const knownCodes = new Set(existingCodeSet);
  explicitCodes.forEach((code) => knownCodes.add(code));
  let nextSequence = 1;
  const assignGeneratedCodes = () => {
    const generatedCodes = allocateVoucherCodes(codePrefix, generatedRows.length, knownCodes, nextSequence);
    generatedRows.forEach((item, index) => {
      item.record.code = generatedCodes[index];
      knownCodes.add(item.record.code);
      nextSequence = Math.max(nextSequence, Number(item.record.code.slice(codePrefix.length)) + 1);
    });
  };
  assignGeneratedCodes();

  parsedRows.forEach((item) => {
    if (access.access.isOutletManager) {
      if (item.record.outlet_id && item.record.outlet_id !== managerOutletId) item.errors.push('outlet is outside your assigned scope');
      item.record.outlet_id = managerOutletId;
    }
  });
  const outletIds = [...new Set(parsedRows.map((item) => item.record.outlet_id).filter((id): id is string => Boolean(id)))];
  const productIds = [...new Set(parsedRows.map((item) => item.record.product_id).filter((id): id is string => Boolean(id)))];
  const [outletChunks, productChunks] = await Promise.all([
    Promise.all(
      chunkIds(outletIds).map((chunk) =>
        access.access.serviceDb.from('outlets').select('id').eq('vendor_id', vendorId).in('id', chunk),
      ),
    ),
    Promise.all(
      chunkIds(productIds).map((chunk) =>
        access.access.serviceDb.from('products').select('id,outlet_id,outlet_offers(outlet_id,status)').eq('vendor_id', vendorId).in('id', chunk),
      ),
    ),
  ]);
  const chunkError = [...outletChunks, ...productChunks].find((result) => result.error)?.error;
  if (chunkError) {
    console.error('[vouchers/bulk] scope lookup failed:', chunkError.message);
    return apiFail('DB_ERROR', 'Unable to verify outlets or products for voucher import.', 500);
  }
  const outlets = outletChunks.flatMap((result) => result.data ?? []);
  const products = productChunks.flatMap((result) => (result.data ?? []) as { id: string; outlet_id: string | null; outlet_offers: { outlet_id: string; status: string | null }[] }[]);
  const validOutletIds = new Set((outlets ?? []).map((item) => item.id));
  const allowedOutletIds = access.access.isOutletManager ? new Set(access.access.outletIds) : validOutletIds;
  const validProductIds = new Set((products ?? []).map((item) => item.id));
  const productById = new Map((products ?? []).map((item) => [item.id, item]));
  parsedRows.forEach((item) => {
    if (item.record.outlet_id && !validOutletIds.has(item.record.outlet_id)) item.errors.push('outlet is not owned by this vendor');
    if (item.record.outlet_id && !allowedOutletIds.has(item.record.outlet_id)) item.errors.push('outlet is outside your assigned scope');
    if (access.access.isOutletManager && !item.record.outlet_id) item.errors.push('outlet is required for outlet managers');
    if (item.record.product_id && !validProductIds.has(item.record.product_id)) item.errors.push('product is not owned by this vendor');
    const product = item.record.product_id ? productById.get(item.record.product_id) : null;
    if (product && item.record.outlet_id && !isProductEligibleForVoucherOutlet({ productOutletId: product.outlet_id, offers: product.outlet_offers.map((offer) => ({ outletId: offer.outlet_id, status: offer.status })), selectedOutletId: item.record.outlet_id })) item.errors.push('product is not sold at the selected outlet');
  });

  const seenCodes = new Set<string>();
  const candidates = parsedRows.filter((item) => {
    if (item.errors.length || seenCodes.has(item.record.code)) {
      if (seenCodes.has(item.record.code)) item.errors.push('duplicate code in CSV');
      return false;
    }
    seenCodes.add(item.record.code);
    return true;
  });
  candidates.forEach((item) => { if (existingCodeSet.has(item.record.code) && !item.generated) item.errors.push('code already exists'); });
  const records = candidates.filter((item) => item.errors.length === 0).map((item) => item.record);
  const failed = parsedRows.filter((item) => item.errors.length > 0).map((item) => ({ row: item.rowNumber, errors: item.errors }));
  const hasInvalidProductScope = failed.some((item) => item.errors.includes('product is not sold at the selected outlet'));
  if (records.length === 0) return apiFail(hasInvalidProductScope ? 'INVALID_PRODUCT_SCOPE' : 'INVALID_CSV', 'No valid voucher rows found.', 400, { failed });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { data, error } = await access.access.serviceDb.from('vouchers').insert(records).select('id,code');
    if (!error) {
      revalidatePublicCatalogue({ promotions: true });
      return apiOk({ inserted: data?.length || 0, failed, items: data || [], generated: generatedRows.length }, { status: 201 });
    }
    if (!generatedRows.length || !error.message.toLowerCase().includes('duplicate') && !error.message.toLowerCase().includes('unique')) return apiFail('DB_ERROR', 'Failed to import vouchers', 400);
    assignGeneratedCodes();
  }
  return apiFail('CODE_GENERATION_FAILED', 'Could not allocate unique voucher codes. Try the upload again.', 409);
}
