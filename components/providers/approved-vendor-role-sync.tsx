"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@/components/providers/auth";

/**
 * Silently syncs client auth roles once when an already-approved vendor owner
 * visits the application status page with a stale customer-only client session.
 */
export function ApprovedVendorRoleSync() {
  const { currentUser, loading, vendorHomeHref, refreshUser } = useAuth();
  const syncedUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (loading || !currentUser || vendorHomeHref) return;
    if (syncedUserIdRef.current === currentUser.id) return;
    syncedUserIdRef.current = currentUser.id;
    void refreshUser();
  }, [loading, currentUser, vendorHomeHref, refreshUser]);

  return null;
}
