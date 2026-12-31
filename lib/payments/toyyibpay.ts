import 'server-only';

import { createHash, timingSafeEqual } from 'node:crypto';
import {
  resolveToyyibPayEnvironment,
  TOYYIBPAY_PRODUCTION_BASE_URL,
  TOYYIBPAY_SANDBOX_BASE_URL,
} from '@/lib/payments/app-url';
import type {
  CheckoutPaymentProvider,
  CheckoutPaymentRequest,
  CheckoutPaymentSession,
  CheckoutPaymentStatus,
} from '@/lib/payments/provider-contract';

const BILL_CODE_PATTERN = /^[A-Za-z0-9]{8}$/;
const CALLBACK_HASH_PATTERN = /^[0-9a-f]{32}$/i;

type FetchImplementation = typeof globalThis.fetch;

type ToyyibPayProviderOptions = {
  fetchImplementation?: FetchImplementation;
  timeoutMs?: number;
};

type ToyyibPayConfig = {
  userSecretKey: string;
  categoryCode: string;
  baseUrl: typeof TOYYIBPAY_SANDBOX_BASE_URL | typeof TOYYIBPAY_PRODUCTION_BASE_URL;
};

export type ToyyibPayPaymentEvidence = {
  status: CheckoutPaymentStatus;
  rawStatus: '1' | '2' | '3' | '4';
  amountSen: number;
  providerEventReference: string;
  externalReference: string;
  duplicatePaymentReferences?: string[];
};

function readConfiguration(): ToyyibPayConfig | null {
  const userSecretKey = process.env.TOYYIBPAY_USER_SECRET_KEY?.trim() ?? '';
  const categoryCode = process.env.TOYYIBPAY_CATEGORY_CODE?.trim() ?? '';
  const resolvedEnv = resolveToyyibPayEnvironment();

  if (!userSecretKey || !categoryCode || !resolvedEnv) return null;

  return { userSecretKey, categoryCode, baseUrl: resolvedEnv.baseUrl };
}

export function isToyyibPayProduction(): boolean {
  return readConfiguration()?.baseUrl === TOYYIBPAY_PRODUCTION_BASE_URL;
}

export function formatToyyibPayBillDescription(
  orderId: string,
  items?: ReadonlyArray<{ name: string; quantity: number }>,
): string {
  // ToyyibPay billDescription permits max 100 alphanumeric chars, spaces, and '_'.
  const safeOrderRef = orderId.replace(/[^A-Za-z0-9_ ]/g, '').trim();
  const fallback = (safeOrderRef ? `MYLawatan order ${safeOrderRef}` : 'MYLawatan order').slice(0, 100);
  if (!items || items.length === 0) return fallback;

  const validItems = items.filter((item) => Number.isFinite(item.quantity) && item.quantity > 0);
  if (validItems.length === 0) return fallback;

  if (validItems.length === 1) {
    const only = validItems[0]!;
    const qty = Math.floor(only.quantity);
    const suffix = ` x${qty}`;
    const safeName = only.name.replace(/[^A-Za-z0-9_ ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!safeName) return fallback;
    const maxNameLen = Math.max(0, 100 - suffix.length);
    const clippedName = safeName.slice(0, maxNameLen).trim();
    return clippedName ? `${clippedName}${suffix}` : fallback;
  }

  const totalQty = validItems.reduce((sum, item) => sum + Math.floor(item.quantity), 0);
  const shortOrderRef = safeOrderRef.slice(0, 8);
  const multi = shortOrderRef
    ? `${totalQty} items for order ${shortOrderRef}`
    : `${totalQty} items for order`;
  return multi.slice(0, 100);
}

function isAllowedServerUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:') return true;
    return process.env.NODE_ENV !== 'production'
      && url.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}

function isValidPaymentRequest(input: CheckoutPaymentRequest): boolean {
  if (!Number.isSafeInteger(input.amountSen) || input.amountSen <= 0 || input.currency !== 'MYR') {
    return false;
  }

  if (!input.checkoutSessionId.trim() || !input.orderId.trim()) return false;
  if (!input.customer.name.trim() || !input.customer.email.trim() || !input.customer.phone.trim()) {
    return false;
  }

  return isAllowedServerUrl(input.returnUrl) && isAllowedServerUrl(input.callbackUrl);
}

function mapTransactionStatus(status: string): CheckoutPaymentStatus | null {
  if (status === '1') return 'succeeded';
  if (status === '2' || status === '4') return 'pending';
  if (status === '3') return 'failed';
  return null;
}

function parseProviderAmountSen(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{1,10}(?:\.\d{1,2})?$/.test(value)) return null;
  const [ringgit, sen = ''] = value.split('.');
  const result = Number(ringgit) * 100 + Number(sen.padEnd(2, '0'));
  return Number.isSafeInteger(result) && result > 0 ? result : null;
}

async function postForm(
  fetchImplementation: FetchImplementation,
  url: string,
  form: URLSearchParams,
  timeoutMs: number,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImplementation(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('toyyibpay_unavailable');
  }

  if (!response.ok) throw new Error('toyyibpay_unavailable');

  try {
    return await response.json();
  } catch {
    throw new Error('toyyibpay_invalid_response');
  }
}

export function formatToyyibPayExpiry(date: Date): string {
  // Malaysia Time (MYT) is permanently UTC+8 with no DST. Fixed-offset arithmetic
  // avoids Intl hour12:false emitting "24:xx:xx" during the midnight hour.
  const myt = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = pad(myt.getUTCDate());
  const month = pad(myt.getUTCMonth() + 1);
  const year = String(myt.getUTCFullYear()).padStart(4, '0');
  const hour = pad(myt.getUTCHours());
  const minute = pad(myt.getUTCMinutes());
  const second = pad(myt.getUTCSeconds());
  return `${day}-${month}-${year} ${hour}:${minute}:${second}`;
}

export class ToyyibPayProvider implements CheckoutPaymentProvider {
  readonly name = 'toyyibpay' as const;

  private readonly fetchImplementation: FetchImplementation;
  private readonly timeoutMs: number;

  constructor(options: ToyyibPayProviderOptions = {}) {
    this.fetchImplementation = options.fetchImplementation ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  isConfigured(): boolean {
    return readConfiguration() !== null;
  }

  async createPayment(input: CheckoutPaymentRequest): Promise<CheckoutPaymentSession> {
    const config = readConfiguration();
    if (!config) throw new Error('toyyibpay_not_configured');
    if (!isValidPaymentRequest(input)) throw new Error('toyyibpay_invalid_request');

    const parsedExpiry = input.expiresAt ? new Date(input.expiresAt) : null;
    const expiryDate = parsedExpiry && !Number.isNaN(parsedExpiry.getTime()) && parsedExpiry.getTime() > Date.now()
      ? parsedExpiry
      : new Date(Date.now() + 15 * 60 * 1000);
    const billExpiryDate = formatToyyibPayExpiry(expiryDate);
    const form = new URLSearchParams({
      userSecretKey: config.userSecretKey,
      categoryCode: config.categoryCode,
      billName: `MYLawatan ${input.orderId.replace(/[^A-Za-z0-9]/g, '').slice(0, 8)}`,
      billDescription: formatToyyibPayBillDescription(input.orderId, input.items),
      billPriceSetting: '1',
      billPayorInfo: '1',
      billAmount: String(input.amountSen),
      billReturnUrl: input.returnUrl,
      billCallbackUrl: input.callbackUrl,
      billExternalReferenceNo: input.checkoutSessionId,
      billTo: input.customer.name,
      billEmail: input.customer.email,
      billPhone: input.customer.phone,
      billSplitPayment: '0',
      billPaymentChannel: '2',
      billExpiryDate,
    });
    const payload = await postForm(
      this.fetchImplementation,
      `${config.baseUrl}/index.php/api/createBill`,
      form,
      this.timeoutMs,
    );

    if (!Array.isArray(payload) || payload.length !== 1) {
      throw new Error('toyyibpay_invalid_response');
    }
    const billCode = (payload[0] as { BillCode?: unknown } | null)?.BillCode;
    if (typeof billCode !== 'string' || !BILL_CODE_PATTERN.test(billCode)) {
      throw new Error('toyyibpay_invalid_response');
    }

    return {
      provider: this.name,
      providerPaymentId: billCode,
      actionUrl: `${config.baseUrl}/${billCode}`,
    };
  }

  async getPaymentStatus(providerPaymentId: string): Promise<CheckoutPaymentStatus> {
    const payload = await this.getBillTransactions(providerPaymentId);
    if (payload.length === 0) return 'pending';

    const statuses = payload.map((item) => String(
      (item as { billpaymentStatus?: unknown } | null)?.billpaymentStatus ?? '',
    ));
    if (statuses.some((status) => mapTransactionStatus(status) === null)) {
      throw new Error('toyyibpay_invalid_response');
    }
    if (statuses.includes('1')) return 'succeeded';
    if (statuses.some((status) => status === '2' || status === '4')) return 'pending';
    return 'failed';
  }

  async getPaymentEvidence(providerPaymentId: string): Promise<ToyyibPayPaymentEvidence | null> {
    const payload = await this.getBillTransactions(providerPaymentId);
    if (payload.length === 0) return null;

    const evidence: ToyyibPayPaymentEvidence[] = [];
    for (const item of payload) {
      const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      const rawStatus = String(record.billpaymentStatus ?? '');
      const status = mapTransactionStatus(rawStatus);
      const amountSen = parseProviderAmountSen(record.billpaymentAmount);
      const providerEventReference = typeof record.billpaymentInvoiceNo === 'string'
        ? record.billpaymentInvoiceNo.trim()
        : '';
      const externalReference = typeof record.billExternalReferenceNo === 'string'
        ? record.billExternalReferenceNo.trim()
        : '';
      const isValid = Boolean(status)
        && ['1', '2', '3', '4'].includes(rawStatus)
        && amountSen !== null
        && /^[A-Za-z0-9_-]{1,253}$/.test(providerEventReference)
        && externalReference.length > 0
        && externalReference.length <= 255;
      if (!isValid) {
        // Never silently ignore a malformed succeeded row; non-paid abandoned attempts
        // on the same bill must not hide a valid succeeded payment row.
        if (rawStatus === '1') {
          throw new Error('toyyibpay_invalid_response');
        }
        continue;
      }
      evidence.push({
        status: status!,
        rawStatus: rawStatus as ToyyibPayPaymentEvidence['rawStatus'],
        amountSen: amountSen!,
        providerEventReference,
        externalReference,
      });
    }

    if (evidence.length === 0) {
      throw new Error('toyyibpay_invalid_response');
    }

    const succeeded = evidence.filter((item) => item.status === 'succeeded');
    if (succeeded.length > 0) {
      const distinctRefs = [...new Set(succeeded.map((item) => item.providerEventReference))];
      const primary = succeeded[0]!;
      return distinctRefs.length > 1
        ? { ...primary, duplicatePaymentReferences: distinctRefs.slice(1) }
        : primary;
    }

    return evidence.find((item) => item.status === 'pending')
      ?? evidence[0]
      ?? null;
  }

  async deactivateBill(providerPaymentId: string): Promise<'deactivated' | 'unavailable'> {
    const config = readConfiguration();
    if (!config || !BILL_CODE_PATTERN.test(providerPaymentId)) return 'unavailable';
    try {
      const payload = await postForm(
        this.fetchImplementation,
        `${config.baseUrl}/index.php/api/inactiveBill`,
        new URLSearchParams({
          secretKey: config.userSecretKey,
          billCode: providerPaymentId,
        }),
        this.timeoutMs,
      );
      const record = Array.isArray(payload) ? payload[0] : payload;
      if (!record || typeof record !== 'object') return 'unavailable';
      const typed = record as { status?: unknown; msg?: unknown; result?: unknown };
      const status = String(typed.status ?? '').trim().toLowerCase();
      if (status === 'success') return 'deactivated';
      const detail = `${String(typed.msg ?? '')} ${String(typed.result ?? '')}`.trim();
      if (/(already\s+inactive|already\s+expired|bill\s+has\s+expired)/i.test(detail)) {
        return 'deactivated';
      }
      return 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  private async getBillTransactions(providerPaymentId: string): Promise<unknown[]> {
    const config = readConfiguration();
    if (!config) throw new Error('toyyibpay_not_configured');
    if (!BILL_CODE_PATTERN.test(providerPaymentId)) throw new Error('toyyibpay_invalid_request');

    const payload = await postForm(
      this.fetchImplementation,
      `${config.baseUrl}/index.php/api/getBillTransactions`,
      new URLSearchParams({ billCode: providerPaymentId }),
      this.timeoutMs,
    );

    if (!Array.isArray(payload)) throw new Error('toyyibpay_invalid_response');
    return payload;
  }
}

export function verifyToyyibPayCallback(input: {
  userSecretKey: string;
  status: string;
  orderId: string;
  refno: string;
  receivedHash: string;
}): boolean {
  if (!input.userSecretKey || !CALLBACK_HASH_PATTERN.test(input.receivedHash)) return false;

  const expected = Buffer.from(createHash('md5')
    .update(`${input.userSecretKey}${input.status}${input.orderId}${input.refno}ok`)
    .digest('hex'), 'hex');
  const received = Buffer.from(input.receivedHash, 'hex');
  return expected.length === received.length && timingSafeEqual(expected, received);
}
