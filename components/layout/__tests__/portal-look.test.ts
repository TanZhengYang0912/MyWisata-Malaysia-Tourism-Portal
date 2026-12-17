import { describe, expect, it } from 'vitest';
import { readPortalMaterial, watchScrolledTopbar } from '../portal-look';

function fakeHeader() {
  const attributes = new Set<string>();
  return {
    attributes,
    toggleAttribute(name: string, force?: boolean) {
      if (force) attributes.add(name);
      else attributes.delete(name);
      return Boolean(force);
    },
    removeAttribute(name: string) {
      attributes.delete(name);
    },
  };
}

function fakeScroller(kind: 'window' | 'element') {
  const listeners = new Set<() => void>();
  const target = {
    scrollY: 0,
    scrollTop: 0,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  if (kind === 'element') delete (target as Partial<typeof target>).scrollY;
  return {
    target,
    listeners,
    scrollTo(value: number) {
      if (kind === 'window') target.scrollY = value;
      else target.scrollTop = value;
      listeners.forEach((listener) => listener());
    },
  };
}

describe('watchScrolledTopbar', () => {
  it('marks the topbar once the window scrolls past 8px and cleans up', () => {
    const header = fakeHeader();
    const scroller = fakeScroller('window');
    const stop = watchScrolledTopbar(header, scroller.target);
    expect(header.attributes.has('data-scrolled')).toBe(false);
    scroller.scrollTo(9);
    expect(header.attributes.has('data-scrolled')).toBe(true);
    scroller.scrollTo(4);
    expect(header.attributes.has('data-scrolled')).toBe(false);
    stop();
    expect(scroller.listeners.size).toBe(0);
  });

  it('reads scrollTop from an element scroll container such as admin-main', () => {
    const header = fakeHeader();
    const scroller = fakeScroller('element');
    scroller.target.scrollTop = 40;
    const stop = watchScrolledTopbar(header, scroller.target);
    expect(header.attributes.has('data-scrolled')).toBe(true);
    stop();
    expect(header.attributes.has('data-scrolled')).toBe(false);
  });
});

describe('readPortalMaterial', () => {
  it('maps the saved preference and forced conditions', () => {
    const env = (overrides: Partial<Parameters<typeof readPortalMaterial>[0]> = {}) => ({
      prefersSolid: false,
      supportsBlur: true,
      saved: null as string | null,
      ...overrides,
    });
    expect(readPortalMaterial(env())).toBe('glass');
    expect(readPortalMaterial(env({ saved: 'true' }))).toBe('solid');
    expect(readPortalMaterial(env({ prefersSolid: true }))).toBe('forced');
    expect(readPortalMaterial(env({ supportsBlur: false }))).toBe('forced');
  });
});
