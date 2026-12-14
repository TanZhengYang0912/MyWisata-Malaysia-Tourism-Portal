import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { adminSiteOrigin, adminSiteOriginFor, isStaffSitePath, siteSplit } from '../site-address';

const env = { ADMIN_SITE_URL: 'https://ops.example.my', NEXT_PUBLIC_SITE_URL: 'https://example.my' };
const at = (host: string, path: string, headers: Record<string, string> = {}) =>
  new NextRequest(`https://${host}${path}`, { headers: { host, ...headers } });

describe('separate staff and user addresses', () => {
  it('changes nothing when no admin address is set', () => {
    expect(siteSplit(at('example.my', '/admin/dashboard'), { NEXT_PUBLIC_SITE_URL: env.NEXT_PUBLIC_SITE_URL })).toEqual({ adminHost: false });
  });

  it('hides every staff page and API on the user address', async () => {
    for (const path of ['/admin', '/admin/withdrawals/1', '/staff', '/staff-login', '/staff-invitations/t', '/auth/staff-mfa']) {
      const { response } = siteSplit(at('example.my', path), env);
      expect(response?.headers.get('x-middleware-rewrite'), path).toContain('/__not-found');
      expect(response?.headers.get('location'), path).toBeNull();
    }
    for (const path of ['/api/admin/withdrawals', '/api/admin-ai/ask', '/api/staff/jit', '/api/auth/staff-sign-in', '/api/auth/staff-step-up']) {
      const { response } = siteSplit(at('example.my', path), env);
      expect(response?.status, path).toBe(404);
    }
  });

  it('never reveals the admin address from the user address', () => {
    const { response } = siteSplit(at('example.my', '/admin'), env);
    expect(JSON.stringify([...response!.headers])).not.toContain('ops.example.my');
  });

  it('leaves user pages alone on the user address', () => {
    for (const path of ['/', '/login', '/customer', '/vendor/dashboard', '/event-staff', '/api/auth/me', '/staffing', '/sitemap.xml']) {
      expect(siteSplit(at('example.my', path), env), path).toEqual({ adminHost: false, response: undefined });
    }
  });

  it('serves staff pages and shared APIs on the admin address', () => {
    for (const path of ['/admin/dashboard', '/staff-login', '/api/admin/withdrawals', '/api/auth/me', '/api/locale', '/auth/callback', '/manifest.webmanifest']) {
      expect(siteSplit(at('ops.example.my', path), env), path).toEqual({ adminHost: true });
    }
  });

  it('sends the admin home and /login to staff sign-in, and user pages to the user site', () => {
    expect(siteSplit(at('ops.example.my', '/'), env).response?.headers.get('location')).toBe('https://ops.example.my/staff-login');
    expect(siteSplit(at('ops.example.my', '/login?next=%2Fadmin'), env).response?.headers.get('location')).toBe('https://ops.example.my/staff-login?next=%2Fadmin');
    expect(siteSplit(at('ops.example.my', '/customer/events?x=1'), env).response?.headers.get('location')).toBe('https://example.my/customer/events?x=1');
  });

  it('keeps the admin address out of search engines', async () => {
    const { response } = siteSplit(at('ops.example.my', '/robots.txt'), env);
    expect(await response!.text()).toContain('Disallow: /');
  });

  it('does not expose the public sitemap on the admin address', () => {
    const { adminHost, response } = siteSplit(at('ops.example.my', '/sitemap.xml'), env);

    expect(adminHost).toBe(true);
    expect(response?.headers.get('x-middleware-rewrite')).toContain('/__not-found');
  });

  it('recognises the admin address behind the hosting proxy', () => {
    expect(siteSplit(at('127.0.0.1:3000', '/admin', { 'x-forwarded-host': 'example.my, ops.example.my' }), env).adminHost).toBe(true);
    expect(siteSplit(at('127.0.0.1:3000', '/admin', { 'x-forwarded-host': 'ops.example.my, example.my' }), env).adminHost).toBe(false);
  });

  it('ignores spoofed x-forwarded-host when a non-loopback user Host header is present', () => {
    const spoofed = at('example.my', '/admin', { 'x-forwarded-host': 'ops.example.my' });
    const split = siteSplit(spoofed, env);
    expect(split.adminHost).toBe(false);
    expect(split.response?.headers.get('x-middleware-rewrite')).toContain('/__not-found');
    expect(adminSiteOriginFor(spoofed, env)).toBeNull();
  });

  it('fails closed when the admin address is misconfigured', () => {
    const bad = { ...env, ADMIN_SITE_URL: 'http://ops.example.my/path' };
    expect(() => adminSiteOrigin(bad)).toThrow();
    expect(siteSplit(at('ops.example.my', '/admin'), bad).response?.headers.get('x-middleware-rewrite')).toContain('/__not-found');
  });

  it('accepts local development addresses', () => {
    expect(adminSiteOrigin({ ADMIN_SITE_URL: 'http://admin.localhost:3000' })).toBe('http://admin.localhost:3000');
    expect(adminSiteOriginFor(new Request('http://admin.localhost:3000/auth/callback', { headers: { host: 'admin.localhost:3000' } }), { ADMIN_SITE_URL: 'http://admin.localhost:3000' })).toBe('http://admin.localhost:3000');
    expect(adminSiteOriginFor(new Request('http://localhost:3000/auth/callback', { headers: { host: 'localhost:3000' } }), { ADMIN_SITE_URL: 'http://admin.localhost:3000' })).toBeNull();
  });

  it('does not treat look-alike user paths as staff paths', () => {
    expect(isStaffSitePath('/staffing')).toBe(false);
    expect(isStaffSitePath('/administrator')).toBe(false);
    expect(isStaffSitePath('/api/admins')).toBe(false);
  });
});
