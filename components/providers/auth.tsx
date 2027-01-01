"use client";

// Contract #1: AuthContext — { currentUser, roles, activeVendorId, activeOutletIds }.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { clearCurrentUser, setCurrentUser as setStoredCurrentUser } from "@/backend/domains/current-user";
import { createClient } from "@/lib/supabase/client";
import { pickDemoRole } from "@/lib/auth/demo-user-role";
import {
  canAccessCustomerPortal,
  getRoleHomePath,
  getVendorPortalDestination,
  hasAnyRole,
  isInternalStaff as hasInternalStaffRole,
  normalizeRoles,
} from "@/lib/auth/role-helpers";
import { DEMO_SIGN_IN_CAPTCHA_FAILED_CODE, DemoSignInCaptchaError } from "@/lib/auth/demo-signin-error";
import { accountGate, canSuspendedAccessPath } from "@/lib/account/lifecycle";
import { resolveCustomerCapabilities, type CustomerCapabilitySnapshot } from "@/lib/auth/customer-capabilities";
import { isStaffProtectedPath, staffMfaDestination, staffVerificationDestination } from '@/lib/auth/staff-route-boundaries';
import { staffIdleReason } from '@/lib/auth/staff-idle-config';
import type { VerificationFacts } from "@/lib/entitlements/types";
import type { Role, User } from "@/backend/core/types";
import type { StaffModule, StaffPermissionKey } from "@/lib/staff-permissions/types";
import { clearTabShop, installTabShopHeader, readTabShop, setTabShop } from "@/lib/vendor/tab-shop";
import type { VendorWorkspace } from "@/lib/vendor/workspace-key";

// At import, before any component can send a request.
installTabShopHeader();

export type AuthRevalidationSnapshot = {
  user: User | null;
  roles: Role[];
  vendorKind?: "shop" | "event";
};

interface AuthContextValue {
  staffVerified: boolean;
  staffPasskeyRequired: boolean;
  staffMfaRequired: boolean;
  currentUser: User | null;
  roles: Role[];
  isCustomer: boolean;
  isInternalStaff: boolean;
  vendorHomeHref: "/vendor/dashboard" | "/vendor/events" | null;
  activeVendorId?: string;
  activeVendorKind?: "shop" | "event";
  activeOutletIds?: string[];
  activeOutletName?: string;
  /** Status of the shop this person works in now; null without one. */
  activeVendorStatus?: string | null;
  /** Every shop this person owns and every outlet they manage. */
  workspaces: VendorWorkspace[];
  activeWorkspaceKey: string | null;
  /** They have several, and this tab still has to pick one at /vendor/choose. */
  workspaceChoiceNeeded: boolean;
  /** The shop owner closed the outlet this manager runs. */
  activeOutletClosed?: boolean;
  capabilities: CustomerCapabilitySnapshot;
  verificationFacts: VerificationFacts | null;
  entitlementGeneration: number;
  staffRoleNames: string[];
  staffPermissionKeys: StaffPermissionKey[];
  staffModules: StaffModule[];
  staffPermissionExpiresAt: string | null;
  loading: boolean;
  switchUser: (id: string, user?: User, captchaToken?: string) => Promise<StaffSessionUser | null>;
  refreshUser: () => Promise<void>;
  revalidateUser: () => Promise<AuthRevalidationSnapshot>;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const GUEST_CAPABILITIES = resolveCustomerCapabilities(null);
type StaffSessionUser = User & {
  staffVerified: boolean;
  staffPasskeyRequired: boolean;
  staffMfaRequired: boolean;
  staffPermissionExpiresAt: string | null;
};

type AuthIdentityState = {
  user: User | null;
  roles: Role[];
};

type AuthMeUser = {
  staffVerified?: boolean;
  staffPasskeyRequired?: boolean;
  staffMfaRequired?: boolean;
  id: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
  tier: User["verificationTier"];
  roles: Role[];
  activeVendorId: string | null;
  activeVendorName: string | null;
  activeVendorKind?: "shop" | "event" | null;
  activeVendorLogoUrl?: string | null;
  activeVendorStatus?: string | null;
  workspaces?: VendorWorkspace[];
  activeWorkspaceKey?: string | null;
  workspaceGone?: boolean;
  workspaceChoiceNeeded?: boolean;
  activeOutletIds: string[];
  activeOutletName: string | null;
  activeOutletClosed?: boolean;
  city: string | null;
  country: string | null;
  phone: string | null;
  status: User["status"];
  capabilities: CustomerCapabilitySnapshot;
  verificationFacts: VerificationFacts;
  entitlementGeneration: number;
  staffRoleNames: string[];
  staffPermissionKeys: StaffPermissionKey[];
  staffModules: StaffModule[];
  staffPermissionExpiresAt?: string | null;
};

type AuthRequest = { generation: number; controller: AbortController };

const NO_WORKSPACE = {
  activeVendorStatus: null as string | null,
  workspaces: [] as VendorWorkspace[],
  activeWorkspaceKey: null as string | null,
  workspaceChoiceNeeded: false,
};

/**
 * A person can own one shop and manage an outlet of another. While they work in one of them, the
 * role of the other must not open its pages, so everything that reads roles sees only the current one.
 */
function rolesInWorkspace(roles: Role[], workspace: VendorWorkspace | undefined): Role[] {
  if (!workspace) return roles;
  return roles.filter((role) => (workspace.role === "vendor_owner"
    ? role !== "outlet_manager" && role !== (workspace.vendorKind === "event" ? "vendor_owner" : "event_vendor")
    : role !== "vendor_owner" && role !== "event_vendor"));
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { t: tAuth } = useTranslation("auth");
  const [identity, setIdentity] = useState<AuthIdentityState>({ user: null, roles: [] });
  const currentUser = identity.user;
  const userRoles = identity.roles;
  const [capabilities, setCapabilities] = useState<CustomerCapabilitySnapshot>(GUEST_CAPABILITIES);
  const [verificationFacts, setVerificationFacts] = useState<VerificationFacts | null>(null);
  const [entitlementGeneration, setEntitlementGeneration] = useState(0);
  const [activeOutletIds, setActiveOutletIds] = useState<string[]>([]);
  const [activeOutletName, setActiveOutletName] = useState<string | null>(null);
  const [workspaceState, setWorkspaceState] = useState(NO_WORKSPACE);
  const [activeOutletClosed, setActiveOutletClosed] = useState(false);
  const [staffRoleNames, setStaffRoleNames] = useState<string[]>([]);
  const [staffPermissionKeys, setStaffPermissionKeys] = useState<StaffPermissionKey[]>([]);
  const [staffModules, setStaffModules] = useState<StaffModule[]>([]);
  const [staffPermissionExpiresAt, setStaffPermissionExpiresAt] = useState<string | null>(null);
  const [staffVerified, setStaffVerified] = useState(false);
  const [staffPasskeyRequired, setStaffPasskeyRequired] = useState(true);
  const [staffMfaRequired, setStaffMfaRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const supabase = useMemo(() => createClient(), []);
  const pathname = usePathname();
  const router = useRouter();
  const requestGeneration = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);
  const inFlightRevalidation = useRef<{ userId: string | null; generation: number; promise: Promise<AuthRevalidationSnapshot> } | null>(null);
  const currentUserId = useRef<string | null>(currentUser?.id ?? null);
  useLayoutEffect(() => {
    currentUserId.current = currentUser?.id ?? null;
  }, [currentUser?.id]);

  const beginRequest = useCallback((): AuthRequest => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    const generation = ++requestGeneration.current;
    activeRequest.current = controller;
    return { generation, controller };
  }, []);

  const invalidateRequests = useCallback(() => {
    requestGeneration.current += 1;
    activeRequest.current?.abort();
    activeRequest.current = null;
    inFlightRevalidation.current = null;
  }, []);

  const isCurrentRequest = useCallback((request: AuthRequest) => (
    !request.controller.signal.aborted && request.generation === requestGeneration.current
  ), []);

  const setCurrentUser = useCallback((user: User | null, roles?: Role[]) => {
    setIdentity(user ? { user, roles: roles ?? [user.role] } : { user: null, roles: [] });
  }, []);

  const clearIdentityState = useCallback(() => {
    clearCurrentUser();
    setCurrentUser(null);
    setStaffVerified(false);
    setStaffPasskeyRequired(true);
    setStaffMfaRequired(false);
    setCapabilities(GUEST_CAPABILITIES);
    setVerificationFacts(null);
    setEntitlementGeneration(0);
    setActiveOutletIds([]);
    setActiveOutletName(null);
    setActiveOutletClosed(false);
    setWorkspaceState(NO_WORKSPACE);
    setStaffRoleNames([]);
    setStaffPermissionKeys([]);
    setStaffModules([]);
    setStaffPermissionExpiresAt(null);
  }, [setCurrentUser]);

  const loadSupabaseUser = useCallback(async (authUserId: string, request = beginRequest()): Promise<{ user: StaffSessionUser; roles: Role[] } | null> => {
    if (!isCurrentRequest(request)) return null;
    // A failed answer keeps the shop of this tab; only signing out or another person forgets it.
    if (readTabShop()?.userId !== authUserId) clearTabShop();
    const ask = async (): Promise<AuthMeUser | null> => {
      const response = await fetch("/api/auth/me", { cache: "no-store", signal: request.controller.signal });
      if (!isCurrentRequest(request)) return null;
      if (!response.ok) throw new Error(tAuth("errors.generic"));
      const body = await response.json() as { user?: AuthMeUser };
      if (!isCurrentRequest(request)) return null;
      if (!body.user || body.user.id !== authUserId) throw new Error(tAuth("errors.generic"));
      return body.user;
    };
    try {
      const askedFor = readTabShop()?.key;
      let row = await ask();
      if (row?.workspaceGone) {
        // Another key means the person chose again meanwhile, and that page is already loading.
        const isReplaced = readTabShop()?.key !== askedFor;
        if (!isReplaced) clearTabShop();
        const { pathname: path } = window.location;
        const isPortalPage = (path === "/vendor" || path.startsWith("/vendor/")) && path !== "/vendor/choose";
        if (isReplaced || isPortalPage) {
          // This page belongs to the lost shop, so a new one replaces it. It stays as it is until then.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load drops the lost shop
          if (!isReplaced) window.location.assign("/vendor");
          return await new Promise<never>(() => undefined);
        }
        row = await ask();
      }
      if (!row) return null;
      if (row.activeWorkspaceKey && !readTabShop()) setTabShop(row.id, row.activeWorkspaceKey);

      const role = pickDemoRole(row.roles.map((name) => ({ roles: { name } })));
      const workspaces = row.workspaces ?? [];
      const normalizedRoles = rolesInWorkspace(normalizeRoles(row.roles, role), workspaces.find(({ key }) => key === row.activeWorkspaceKey));
      const name = row.fullName ?? row.email ?? tAuth("userFallback");
      const user: StaffSessionUser = {
        staffVerified: row.staffVerified === true,
        staffPasskeyRequired: row.staffPasskeyRequired !== false,
        staffMfaRequired: row.staffMfaRequired !== false,
        id: row.id,
        name,
        email: row.email,
        role,
        avatarInitial: name[0]?.toUpperCase() ?? "?",
        avatarUrl: row.avatarUrl ?? null,
        city: row.city ?? undefined,
        country: row.country ?? undefined,
        phone: row.phone ?? undefined,
        status: (row.status ?? "active") as User["status"],
        verificationTier: (row.tier ?? "email_unverified") as User["verificationTier"],
        verificationFacts: row.verificationFacts,
        entitlementGeneration: row.entitlementGeneration,
        staffRoleNames: row.staffRoleNames,
        staffPermissionKeys: row.staffPermissionKeys,
        staffModules: row.staffModules ?? [],
        staffPermissionExpiresAt: row.staffPermissionExpiresAt ?? null,
        vendorId: row.activeVendorId ?? undefined,
        vendorName: row.activeVendorName ?? undefined,
        vendorKind: row.activeVendorKind ?? undefined,
        vendorLogoUrl: row.activeVendorLogoUrl ?? null,
        outletId: row.activeOutletIds[0] ?? undefined,
      };
      if (!isCurrentRequest(request)) return null;
      setStoredCurrentUser(user);
      setCurrentUser(user, normalizedRoles);
      setCapabilities(row.capabilities);
      setVerificationFacts(row.verificationFacts);
      setEntitlementGeneration(row.entitlementGeneration);
      setActiveOutletIds(Array.isArray(row.activeOutletIds) ? row.activeOutletIds : []);
      setActiveOutletName(row.activeOutletName);
      setWorkspaceState({
        activeVendorStatus: row.activeVendorStatus ?? null,
        workspaces,
        activeWorkspaceKey: row.activeWorkspaceKey ?? null,
        workspaceChoiceNeeded: row.workspaceChoiceNeeded === true,
      });
      setActiveOutletClosed(Boolean(row.activeOutletClosed));
      setStaffRoleNames(row.staffRoleNames);
      setStaffPermissionKeys(row.staffPermissionKeys);
      setStaffModules(row.staffModules ?? []);
      setStaffPermissionExpiresAt(row.staffPermissionExpiresAt ?? null);
      setStaffVerified(row.staffVerified === true);
      setStaffPasskeyRequired(row.staffPasskeyRequired !== false);
      setStaffMfaRequired(row.staffMfaRequired !== false);
      return { user, roles: normalizedRoles };
    } catch (error) {
      if (!isCurrentRequest(request)) return null;
      throw error;
    } finally {
      if (isCurrentRequest(request)) activeRequest.current = null;
    }
  }, [beginRequest, isCurrentRequest, setCurrentUser, tAuth]);

  useEffect(() => {
    let active = true;
    const request = beginRequest();

    async function load() {
      // The local session only supplies the id to ask for. /api/auth/me
      // verifies it with getUser() on the server and must return that same id,
      // so a stale session still ends signed out, without a second Auth trip.
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user ?? null;
      if (!active || !isCurrentRequest(request)) return;
      if (!user) {
        // Do not trust the old localStorage-only demo selection. Server pages
        // authenticate through Supabase cookies, so both sides must agree.
        clearIdentityState();
        setLoading(false);
        return;
      }
      await loadSupabaseUser(user.id, request);
      if (active && isCurrentRequest(request)) setLoading(false);
    }

    load().catch(() => {
      if (!active || !isCurrentRequest(request)) return;
      clearIdentityState();
      setLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      // The explicit getUser() above owns the initial load. Supabase also
      // emits INITIAL_SESSION when this listener subscribes; handling it here
      // would issue a duplicate /api/auth/me request on every app boot.
      if (_event === "INITIAL_SESSION") return;
      inFlightRevalidation.current = null;
      const authRequest = beginRequest();
      if (!session?.user) {
        // Every way of signing out ends here; whoever signs in next in this tab chooses for themselves.
        if (_event === "SIGNED_OUT") clearTabShop();
        clearIdentityState();
        setLoading(false);
        return;
      }
      const identityChanged = currentUserId.current !== session.user.id;
      if (identityChanged) clearIdentityState();
      // Same-user focus/token refreshes must not unmount guarded page drafts.
      setLoading(identityChanged);
      void loadSupabaseUser(session.user.id, authRequest)
        .catch(() => {
          if (!active || !isCurrentRequest(authRequest)) return;
          clearIdentityState();
        })
        .finally(() => {
          if (active && isCurrentRequest(authRequest)) setLoading(false);
        });
    });

    return () => {
      active = false;
      subscription.unsubscribe();
      invalidateRequests();
    };
  }, [beginRequest, clearIdentityState, invalidateRequests, isCurrentRequest, loadSupabaseUser, supabase]);

  useEffect(() => {
    if (loading || !currentUser) return;
    const gate = accountGate(currentUser.status);
    const destination = gate === "restore" ? "/account-restore" : gate === "suspended" ? "/account-suspended" : null;
    const suspendedSupportPath = gate === "suspended" && canSuspendedAccessPath(pathname);
    if (destination && pathname !== destination && !suspendedSupportPath) router.replace(destination);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.status, loading, pathname, router]);

  const switchUser = useCallback(async (id: string, selectedUser?: User, captchaToken?: string) => {
    const user = selectedUser;
    if (!user || user.id !== id) throw new Error(tAuth('errors.demoLoad'));
    inFlightRevalidation.current = null;
    const request = beginRequest();
    setLoading(true);
    clearIdentityState();

    try {
      const response = await fetch('/api/auth/demo-signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, captchaToken }),
        signal: request.controller.signal,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!isCurrentRequest(request)) return null;
      const isCaptchaFailure = typeof payload === "object"
        && payload !== null
        && "code" in payload
        && payload.code === DEMO_SIGN_IN_CAPTCHA_FAILED_CODE;
      if (isCaptchaFailure) throw new DemoSignInCaptchaError();
      if (!response.ok) throw new Error(tAuth('signIn.error'));

      const loaded = await loadSupabaseUser(id, request);
      if (!loaded || !isCurrentRequest(request)) return null;
      setLoading(false);
      return loaded.user;
    } catch (error) {
      if (!isCurrentRequest(request)) return null;
      invalidateRequests();
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      clearIdentityState();
      setLoading(false);
      if (error instanceof DemoSignInCaptchaError) throw error;
      throw new Error(tAuth('signIn.error'));
    }
  }, [beginRequest, clearIdentityState, invalidateRequests, isCurrentRequest, loadSupabaseUser, supabase, tAuth]);

  const revalidateUser = useCallback(async (): Promise<AuthRevalidationSnapshot> => {
    const activeUserId = currentUserId.current;
    if (inFlightRevalidation.current && inFlightRevalidation.current.userId === activeUserId) {
      return inFlightRevalidation.current.promise;
    }

    const request = beginRequest();
    const promise: Promise<AuthRevalidationSnapshot> = (async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!isCurrentRequest(request)) return { user: null, roles: [] };
        if (!user) {
          clearIdentityState();
          setLoading(false);
          return { user: null, roles: [] };
        }
        const identityChanged = currentUserId.current !== user.id;
        if (identityChanged) clearIdentityState();
        setLoading(identityChanged);
        const loaded = await loadSupabaseUser(user.id, request);
        if (isCurrentRequest(request)) setLoading(false);
        if (!loaded) return { user: null, roles: [] };
        return { user: loaded.user, roles: loaded.roles, vendorKind: loaded.user.vendorKind };
      } catch {
        if (!isCurrentRequest(request)) return { user: null, roles: [] };
        clearIdentityState();
        setLoading(false);
        return { user: null, roles: [] };
      } finally {
        if (inFlightRevalidation.current?.generation === request.generation) {
          inFlightRevalidation.current = null;
        }
      }
    })();

    inFlightRevalidation.current = { userId: activeUserId, generation: request.generation, promise };
    return promise;
  }, [beginRequest, clearIdentityState, isCurrentRequest, loadSupabaseUser, supabase]);

  const refreshUser = useCallback(async () => {
    await revalidateUser();
  }, [revalidateUser]);

  const isInternalStaff = hasInternalStaffRole(userRoles);
  const isCustomer = canAccessCustomerPortal(userRoles);
  const vendorHomeHref = getVendorPortalDestination(userRoles, currentUser?.vendorKind);

  const value: AuthContextValue = {
    staffVerified,
    staffPasskeyRequired,
    staffMfaRequired,
    currentUser,
    roles: userRoles,
    isCustomer,
    isInternalStaff,
    vendorHomeHref,
    activeVendorId: currentUser?.vendorId,
    activeVendorKind: currentUser?.vendorKind,
    activeOutletIds: activeOutletIds.length > 0 ? activeOutletIds : (currentUser?.outletId ? [currentUser.outletId] : undefined),
    activeOutletName: activeOutletName ?? undefined,
    ...workspaceState,
    activeOutletClosed,
    capabilities,
    verificationFacts,
    entitlementGeneration,
    staffRoleNames,
    staffPermissionKeys,
    staffModules,
    staffPermissionExpiresAt,
    loading,
    switchUser,
    refreshUser,
    revalidateUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

/** Guards a route group: redirects unauthenticated users to /login and unauthorized users away. */
export function useRequireRole(
  allowed: Role[],
  options?: { allowUnauthenticated?: boolean | ((pathname: string) => boolean) },
): AuthContextValue {
  const auth = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const allowUnauthenticated = typeof options?.allowUnauthenticated === "function"
    ? options.allowUnauthenticated(pathname)
    : options?.allowUnauthenticated === true;

  useEffect(() => {
    if (auth.loading) return;
    if (!auth.currentUser && allowUnauthenticated) return;
    if (!auth.currentUser) {
      const next = pathname + window.location.search;
      // Staff passwords only work on the staff sign-in page.
      router.replace(isStaffProtectedPath(pathname) ? `${staffVerificationDestination(next)}${staffIdleReason()}` : `/login?next=${encodeURIComponent(next)}`);
      return;
    }

    const effectiveRoles = auth.roles.length > 0 ? auth.roles : [auth.currentUser.role];
    const isCustomerOnlyGate = allowed.length === 1 && allowed[0] === "customer";
    const isAuthorized = isCustomerOnlyGate
      ? canAccessCustomerPortal(effectiveRoles)
      : hasAnyRole(effectiveRoles, allowed);

    if (!isAuthorized) {
      const home = getRoleHomePath(effectiveRoles);
      const destination = home && home !== pathname && !pathname.startsWith(`${home}/`)
        ? home
        : `/login?next=${encodeURIComponent(pathname + window.location.search)}`;
      router.replace(destination);
    } else if (pathname === '/staff' || pathname === '/admin' || pathname.startsWith('/admin/')) {
      if (auth.staffMfaRequired) router.replace(staffMfaDestination(pathname + window.location.search));
      else if (auth.staffPasskeyRequired && !auth.staffVerified) router.replace(staffVerificationDestination(pathname + window.location.search));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowUnauthenticated, auth.loading, auth.currentUser?.id, auth.currentUser?.role, auth.roles, auth.staffVerified, auth.staffPasskeyRequired, auth.staffMfaRequired, pathname]);

  return auth;
}
