const BILL_CODE_PATTERN = /^[A-Za-z0-9]{8}$/;

function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function resolvePaymentAppUrl(): string {
  const configured = process.env.APP_URL?.trim() || process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) throw new Error('payment_app_url_invalid');

  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error('payment_app_url_invalid');
  }

  const production = process.env.NODE_ENV === 'production';
  const https = url.protocol === 'https:';
  const localHttp = !production && url.protocol === 'http:' && isLocalHostname(url.hostname);
  if (
    (!https && !localHttp)
    || Boolean(url.username || url.password)
    || url.pathname !== '/'
    || Boolean(url.search || url.hash)
    || (production && isLocalHostname(url.hostname))
  ) {
    throw new Error('payment_app_url_invalid');
  }

  return url.origin;
}

export const TOYYIBPAY_SANDBOX_BASE_URL = 'https://dev.toyyibpay.com';
export const TOYYIBPAY_PRODUCTION_BASE_URL = 'https://toyyibpay.com';

export function resolveToyyibPayEnvironment(): {
  baseUrl: typeof TOYYIBPAY_SANDBOX_BASE_URL | typeof TOYYIBPAY_PRODUCTION_BASE_URL;
  isProduction: boolean;
} | null {
  const environment = process.env.TOYYIBPAY_ENV?.trim().toLowerCase() || 'sandbox';
  const configuredBaseUrl = process.env.TOYYIBPAY_BASE_URL?.trim().replace(/\/$/, '') ?? '';
  const publicEnvironment = process.env.NEXT_PUBLIC_TOYYIBPAY_ENV?.trim().toLowerCase() ?? '';

  if (publicEnvironment) {
    if (!['production', 'sandbox', 'development'].includes(publicEnvironment)) return null;
    if ((publicEnvironment === 'production') !== (environment === 'production')) return null;
  }

  if (environment === 'production') {
    if (configuredBaseUrl !== TOYYIBPAY_PRODUCTION_BASE_URL) return null;
    return { baseUrl: TOYYIBPAY_PRODUCTION_BASE_URL, isProduction: true };
  }
  if (
    !['sandbox', 'development'].includes(environment)
    || (configuredBaseUrl && configuredBaseUrl !== TOYYIBPAY_SANDBOX_BASE_URL)
  ) {
    return null;
  }
  return { baseUrl: TOYYIBPAY_SANDBOX_BASE_URL, isProduction: false };
}

export function resolveToyyibPayActionUrl(providerPaymentId: string): string {
  if (!BILL_CODE_PATTERN.test(providerPaymentId)) throw new Error('toyyibpay_invalid_response');
  const resolved = resolveToyyibPayEnvironment();
  if (!resolved) throw new Error('toyyibpay_not_configured');
  return `${resolved.baseUrl}/${providerPaymentId}`;
}
