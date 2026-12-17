import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/auth/staff-assurance', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/auth/staff-assurance')>()), requireStaffAssurance: vi.fn(async () => null) }));

// These fixtures represent an already verified staff session; this suite focuses
// on approval-email behavior.
vi.mock('@/lib/auth/staff-assurance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/staff-assurance')>()),
  requireStaffAssurance: vi.fn(async () => null),
}));

const getUser = vi.fn();
const rpc = vi.fn();
const sendCustomVendorEmail = vi.fn();
const requireRecordAudit = vi.fn();
const createServiceClient = vi.fn();

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, rpc }),
}));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient }));
vi.mock('@/lib/email/sender', () => ({ sendCustomVendorEmail }));
vi.mock('@/lib/audit', () => ({
  AuditPersistenceError: class AuditPersistenceError extends Error {},
  recordAudit: requireRecordAudit,
  requireRecordAudit,
}));

const { POST } = await import('../route');

const VENDOR_ID = '11111111-1111-4111-8111-111111111111';

function request(body: Record<string, unknown>) {
  return new Request(`http://localhost/api/admin/vendors/${VENDOR_ID}/approval-email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function callRoute(body: Record<string, unknown>) {
  return POST(request(body), { params: Promise.resolve({ id: VENDOR_ID }) });
}

const VALID_BODY = { email: 'owner@example.com', subject: 'Congratulations!', body: 'Welcome aboard.' };

function mockVendorRow(
  overrides: Record<string, unknown> = {},
  options: { claimed?: { id: string } | null; claimError?: unknown; rollbackError?: unknown } = {},
) {
  const maybeSingle = vi.fn().mockResolvedValue({
    data: { id: VENDOR_ID, status: 'approved', approval_email_sent_at: null, ...overrides },
    error: null,
  });
  const claimMaybeSingle = vi.fn().mockResolvedValue({
    data: options.claimed === undefined ? { id: VENDOR_ID } : options.claimed,
    error: options.claimError ?? null,
  });
  const rollbackEqSentAt = vi.fn().mockResolvedValue({ error: options.rollbackError ?? null });
  const update = vi.fn((payload: Record<string, unknown>) => {
    if (payload.approval_email_sent_at === null) {
      return {
        eq: vi.fn().mockReturnValue({ eq: rollbackEqSentAt }),
      };
    }
    return {
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          is: vi.fn().mockReturnValue({
            select: vi.fn().mockReturnValue({
              maybeSingle: claimMaybeSingle,
            }),
          }),
        }),
      }),
    };
  });
  createServiceClient.mockReturnValue({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle }) }),
      update,
    }),
  });
  return { update, rollbackEqSentAt };
}

describe('POST /api/admin/vendors/[id]/approval-email', () => {
  beforeEach(() => {
    getUser.mockReset();
    rpc.mockReset();
    sendCustomVendorEmail.mockReset();
    requireRecordAudit.mockReset();
    createServiceClient.mockReset();
    getUser.mockResolvedValue({ data: { user: { id: 'admin-1' } } });
    rpc.mockResolvedValue({ data: true, error: null });
    sendCustomVendorEmail.mockResolvedValue({ id: 'msg-1' });
    requireRecordAudit.mockResolvedValue({ audit_id: 'audit-1', notification_ids: [], notification_count: 0 });
  });

  it('requires an authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const response = await callRoute(VALID_BODY);
    expect(response.status).toBe(401);
  });

  it('requires the vendor management permission', async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const response = await callRoute(VALID_BODY);
    expect(response.status).toBe(403);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it('422s on an invalid email', async () => {
    const response = await callRoute({ ...VALID_BODY, email: 'not-an-email' });
    expect(response.status).toBe(422);
  });

  it('404s for an unknown vendor', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    createServiceClient.mockReturnValue({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }) });
    const response = await callRoute(VALID_BODY);
    expect(response.status).toBe(404);
  });

  it('409s when the vendor is not approved', async () => {
    mockVendorRow({ status: 'pending' });
    const response = await callRoute(VALID_BODY);
    expect(response.status).toBe(409);
    expect(sendCustomVendorEmail).not.toHaveBeenCalled();
  });

  it('409s when an approval email was already sent', async () => {
    mockVendorRow({ approval_email_sent_at: '2026-08-01T00:00:00.000Z' });
    const response = await callRoute(VALID_BODY);
    expect(response.status).toBe(409);
    expect(sendCustomVendorEmail).not.toHaveBeenCalled();
  });

  it('rejects non-UUID vendor IDs before querying', async () => {
    const response = await POST(request(VALID_BODY), { params: Promise.resolve({ id: 'bad-id' }) });
    expect(response.status).toBe(422);
    expect(createServiceClient).not.toHaveBeenCalled();
  });

  it('returns 409 ALREADY_SENT when another concurrent request claimed the send', async () => {
    mockVendorRow({}, { claimed: null });
    const response = await callRoute(VALID_BODY);
    expect(response.status).toBe(409);
    expect(sendCustomVendorEmail).not.toHaveBeenCalled();
  });

  it('rolls back the claimed sent timestamp when email send fails', async () => {
    const { update, rollbackEqSentAt } = mockVendorRow();
    sendCustomVendorEmail.mockRejectedValue(new Error('SMTP down'));

    const response = await callRoute(VALID_BODY);

    expect(response.status).toBe(502);
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith({
      approval_email_sent_at: null,
      approval_email_subject: null,
      approval_email_body: null,
    });
    expect(rollbackEqSentAt).toHaveBeenCalledTimes(1);
  });

  it('sends the email, appends the dashboard link, then persists the audit columns', async () => {
    const { update } = mockVendorRow();

    const response = await callRoute(VALID_BODY);

    expect(response.status).toBe(200);
    expect(sendCustomVendorEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.com',
      subject: 'Congratulations!',
      body: expect.stringContaining('Welcome aboard.'),
    }));
    expect(sendCustomVendorEmail).toHaveBeenCalledWith(expect.objectContaining({
      body: expect.stringContaining('Visit your vendor dashboard:'),
    }));
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      approval_email_subject: 'Congratulations!',
      approval_email_body: expect.stringContaining('Visit your vendor dashboard:'),
    }));
    expect(requireRecordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'vendor.approval_email_sent', entityId: VENDOR_ID }));
  });

  it('returns 503 when audit persistence fails after retries', async () => {
    const { AuditPersistenceError } = await import('@/lib/audit');
    mockVendorRow();
    requireRecordAudit.mockRejectedValue(new AuditPersistenceError('audit_down'));

    const response = await callRoute(VALID_BODY);
    expect(response.status).toBe(503);
    expect(requireRecordAudit).toHaveBeenCalledTimes(2);
  });
});
