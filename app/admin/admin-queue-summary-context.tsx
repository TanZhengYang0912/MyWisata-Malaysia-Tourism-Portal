'use client';

import { createContext, useContext } from 'react';
import type { AdminDashboardSummary } from '@/lib/admin/queue-summary';
import type { StaffModule } from '@/lib/staff-permissions/types';

type AdminQueueSummaryContextValue = {
  summary: AdminDashboardSummary | null;
  error: boolean;
  refresh: () => void;
  staffModules?: readonly StaffModule[];
  staffPermissionKeys?: readonly string[];
};

const AdminQueueSummaryContext = createContext<AdminQueueSummaryContextValue>({
  summary: null,
  error: false,
  refresh: () => undefined,
  staffModules: [],
});

export const AdminQueueSummaryProvider = AdminQueueSummaryContext.Provider;

export function useAdminQueueSummary() {
  return useContext(AdminQueueSummaryContext);
}
