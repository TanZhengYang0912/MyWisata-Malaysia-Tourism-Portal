import { describe, expect, it, vi } from 'vitest';

const provider = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/components/providers/auth', () => ({ useAuth: () => provider.value }));

import { useAuth as readAuth } from '../use-auth';

const batik = { key: 'outlet:ipoh', vendorName: 'Batik House', outletName: 'Ipoh' };
const durian = { key: 'owner:durian', vendorName: 'Durian King', outletName: null };
const label = (workspaces: unknown[], activeWorkspaceKey: string | null) => {
  provider.value = { roles: [], currentUser: null, workspaces, activeWorkspaceKey };
  return readAuth().shopLabel;
};

describe('the shop a tab shows', () => {
  it('is named only for a person who has several', () => {
    expect(label([batik, durian], 'outlet:ipoh')).toBe('Batik House, Ipoh');
    expect(label([batik, durian], 'owner:durian')).toBe('Durian King');
    expect(label([batik, durian], null)).toBeNull();
    expect(label([batik], 'outlet:ipoh')).toBeNull();
  });
});
