import { z } from 'zod';
import { apiFail, apiOk, parseBody, databaseUuidSchema } from '@/lib/validation/schemas';
import { authorizeVendor } from '@/lib/vendor-authorization';
import { emitVendorNotification } from '@/lib/vendor-notifications/emit';

interface Props { params: Promise<{ vendorId: string }> }

const assignmentSchema = z.object({ outletId: databaseUuidSchema, userId: databaseUuidSchema }).strict();

type RawUser = { id: string; full_name: string; email: string } | { id: string; full_name: string; email: string }[] | null | undefined;

function normalizeUser(value: RawUser) {
  const user = Array.isArray(value) ? value[0] : value;
  return user ? { id: user.id, fullName: user.full_name, email: user.email } : null;
}

export async function GET(_request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner']);
  if (!access.ok) return access.response;
  const db = access.access.serviceDb;

  const { data: outlets, error: outletError } = await db.from('outlets').select('id,name,city,state').eq('vendor_id', vendorId).order('name');
  if (outletError) {
    console.error('[outlet-managers] failed to load outlets:', outletError.message);
    return apiFail('DB_ERROR', 'Unable to load outlets', 500);
  }
  const outletIds = (outlets || []).map((outlet: { id: string; name: string; city: string; state: string; [key: string]: unknown }) => outlet.id);

  const [{ data: assignments, error: assignmentError }, { data: role, error: roleError }, { data: pendingInvitations, error: invitationError }] = await Promise.all([
    db.from('outlet_managers').select('outlet_id,user_id,users(id,full_name,email)').in('outlet_id', outletIds.length ? outletIds : ['none']),
    db.from('roles').select('id').eq('name', 'outlet_manager').maybeSingle(),
    db.from('outlet_manager_invitations').select('outlet_id,invited_email,expires_at').in('outlet_id', outletIds.length ? outletIds : ['none']).eq('status', 'pending').gt('expires_at', new Date().toISOString()),
  ]);
  if (assignmentError || roleError || invitationError) {
    console.error('[outlet-managers] failed to load manager data:', (assignmentError || roleError || invitationError)?.message);
    return apiFail('DB_ERROR', 'Unable to load outlet managers', 500);
  }

  // Strictly scope eligible managers to users already associated with THIS vendor.
  const { data: roleUsers, error: roleUsersError } = role
    ? await db.from('user_roles').select('user_id,users(id,full_name,email)').eq('role_id', role.id).eq('vendor_id', vendorId)
    : { data: [], error: null };
  if (roleUsersError) {
    console.error('[outlet-managers] failed to load vendor role users:', roleUsersError.message);
    return apiFail('DB_ERROR', 'Unable to load eligible managers', 500);
  }

  const assignmentsByOutlet = new Map((assignments || []).map((assignment: { outlet_id: string; user_id: string; users: RawUser }) => [assignment.outlet_id, {
    userId: assignment.user_id,
    user: normalizeUser(assignment.users),
  }]));
  const invitationsByOutlet = new Map((pendingInvitations || []).map((invitation: { outlet_id: string; invited_email: string; expires_at: string }) => [invitation.outlet_id, {
    email: invitation.invited_email,
    expiresAt: invitation.expires_at,
  }]));

  const eligibleMap = new Map<string, { id: string; fullName: string; email: string }>();
  for (const row of (roleUsers || []) as Array<{ users: RawUser }>) {
    const user = normalizeUser(row.users);
    if (user) eligibleMap.set(user.id, user);
  }
  for (const assignment of (assignments || []) as Array<{ users: RawUser }>) {
    const user = normalizeUser(assignment.users);
    if (user) eligibleMap.set(user.id, user);
  }

  return apiOk({
    outlets: (outlets || []).map((outlet: { id: string; name: string; city: string; state: string; [key: string]: unknown }) => ({
      ...outlet,
      manager: assignmentsByOutlet.get(outlet.id) || null,
      pendingInvitation: invitationsByOutlet.get(outlet.id) || null,
    })),
    eligibleManagers: [...eligibleMap.values()],
  });
}

export async function POST(request: Request, { params }: Props) {
  const { vendorId } = await params;
  const access = await authorizeVendor(vendorId, ['vendor_owner'], { requireApproved: true });
  if (!access.ok) return access.response;
  const parsed = await parseBody(request, assignmentSchema);
  if (!parsed.ok) return parsed.response;
  const { outletId, userId } = parsed.data;
  const db = access.access.serviceDb;

  const [{ data: outlet }, { data: role }] = await Promise.all([
    db.from('outlets').select('id').eq('id', outletId).eq('vendor_id', vendorId).maybeSingle(),
    db.from('roles').select('id').eq('name', 'outlet_manager').maybeSingle(),
  ]);
  if (!outlet) return apiFail('INVALID_OUTLET', 'Outlet not found in this vendor', 400);
  if (!role) return apiFail('DB_ERROR', 'Outlet Manager role is not configured', 500);

  // Prevent cross-tenant takeover and silent re-instatement of revoked managers:
  // target user must currently hold an outlet_manager role scoped to THIS vendor.
  const [{ data: vendorScopedRole }, { data: outletAssignment }, { data: userAssignment }] = await Promise.all([
    db.from('user_roles').select('user_id').eq('user_id', userId).eq('role_id', role.id).eq('vendor_id', vendorId).limit(1).maybeSingle(),
    db.from('outlet_managers').select('user_id').eq('outlet_id', outletId).maybeSingle(),
    db.from('outlet_managers').select('outlet_id').eq('user_id', userId).maybeSingle(),
  ]);
  if (!vendorScopedRole) {
    return apiFail('FORBIDDEN', 'This user is not an active Outlet Manager in your vendor. Send an invitation instead.', 403);
  }
  if (outletAssignment && outletAssignment.user_id !== userId) return apiFail('CONFLICT', 'This outlet already has an Outlet Manager', 409);
  if (userAssignment && userAssignment.outlet_id !== outletId) return apiFail('CONFLICT', 'This manager is already assigned to another outlet', 409);

  const { error: assignmentError } = await db.from('outlet_managers').upsert({ outlet_id: outletId, user_id: userId }, { onConflict: 'outlet_id' });
  if (assignmentError) {
    console.error('[outlet-managers] failed to save assignment:', assignmentError.message);
    return apiFail('DB_ERROR', 'Unable to assign outlet manager', 400);
  }
  const { error: roleError } = await db.from('user_roles').upsert({ user_id: userId, role_id: role.id, vendor_id: vendorId, outlet_id: outletId }, { onConflict: 'user_id,role_id,vendor_id,outlet_id' });
  if (roleError) {
    console.error('[outlet-managers] failed to save role assignment:', roleError.message);
    return apiFail('DB_ERROR', 'Unable to assign outlet manager role', 400);
  }
  void emitVendorNotification({
    eventKey: `manager:grant:${vendorId}:${outletId}:${userId}`,
    vendorId,
    outletId,
    audience: 'owner_and_assigned_outlet',
    category: 'vendor_account',
    type: 'vendor_manager_permission_granted',
    title: 'Outlet Manager assigned',
    body: 'An Outlet Manager has been assigned to your outlet.',
    link: '/vendor/outlets',
    email: true,
    reference: outletId,
    metadata: { action: 'grant' },
    serviceDb: db,
  }).catch((notificationError) => console.error('[vendor-notifications] manager grant event failed', notificationError));
  return apiOk({ outletId, userId });
}
