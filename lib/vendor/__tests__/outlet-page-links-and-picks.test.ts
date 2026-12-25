import { describe, expect, it } from 'vitest';
import { requestErrorMessage } from '@/lib/request-error-message';
import { AUTO_COVER_ASSET_ID, resolveOutletCover } from '@/lib/vendor/outlet-cover';
import { hasBrokenOutletLink, isBrokenOutletLink, normalizeOutletLink } from '@/lib/vendor/outlet-link';
import { pickedProducts } from '@/lib/vendor/outlet-product-block';

describe('outlet page links', () => {
  it.each([
    ['https://shop.my/a?b=1', 'https://shop.my/a?b=1'], ['www.shop.com', 'https://www.shop.com'], [' shop.com.my/menu ', 'https://shop.com.my/menu'],
    ['tel:+60123456789', 'tel:+60123456789'], ['mailto:hi@shop.my', 'mailto:hi@shop.my'], ['/customer/explore', '/customer/explore'], ['#full-menu', '#full-menu'],
  ])('opens %s', (typed, link) => expect(normalizeOutletLink(typed)).toBe(link));

  it.each(['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', '//evil.com', 'vbscript:x', 'hello world', 'java\nscript:alert(1)', '/\\evil.com'])(
    'refuses %s', (typed) => expect(normalizeOutletLink(typed)).toBeNull());

  it('treats an empty link as fine and finds a broken one anywhere on the page', () => {
    expect(isBrokenOutletLink('')).toBe(false);
    expect(hasBrokenOutletLink({ hero: {}, blocks: [{ buttonLink: '#full-menu' }] })).toBe(false);
    expect(hasBrokenOutletLink({ hero: {}, blocks: [{ videoUrl: 'javascript:alert(1)' }] })).toBe(true);
  });
});

describe('outlet cover', () => {
  const library = ['new.jpg', 'old.jpg'];
  it('shows the cover the manager chose, uploaded or from the shop photos', () => {
    expect(resolveOutletCover({ imageUrl: 'upload.jpg' }, library)).toBe('upload.jpg');
    expect(resolveOutletCover({ imageUrl: 'old.jpg', assetId: 'shop:1:old.jpg' }, library)).toBe('old.jpg');
  });
  it('follows the shop photos when nobody chose a cover or the chosen photo was removed', () => {
    expect(resolveOutletCover({ imageUrl: 'old.jpg', assetId: AUTO_COVER_ASSET_ID }, library)).toBe('new.jpg');
    expect(resolveOutletCover({ imageUrl: 'gone.jpg', assetId: 'shop:0:gone.jpg' }, library)).toBe('new.jpg');
    expect(resolveOutletCover({}, [], 'page.jpg')).toBe('page.jpg');
  });
});

describe('hand-picked products', () => {
  const products = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('keeps the chosen order and leaves out what cannot be sold', () => {
    expect(pickedProducts({ type: 'product_grid', productMode: 'manual', productIds: ['c', 'x', 'a'] }, products)).toEqual([{ id: 'c' }, { id: 'a' }]);
  });
  it('gives automatic blocks no list of their own', () => {
    expect(pickedProducts({ type: 'product_grid', productMode: 'auto_top', productIds: ['a'] }, products)).toEqual([]);
  });
});

it('hides the browser wording of a lost connection but keeps messages from our server', () => {
  expect(requestErrorMessage(new TypeError('Failed to fetch'), 'Could not save')).toBe('Could not save');
  expect(requestErrorMessage(new Error('Code already used'), 'Could not save')).toBe('Code already used');
});

it("accepts phone numbers and chat links written with spaces", () => {
  expect(normalizeOutletLink("tel:+60 12-345 6789")).toBe("tel:+6012-3456789");
  expect(normalizeOutletLink("https://wa.me/60123456789?text=Hi there")).toBe("https://wa.me/60123456789?text=Hi%20there");
  expect(normalizeOutletLink("https://exa mple.com")).toBeNull();
  expect(normalizeOutletLink("javascript: alert(1)")).toBeNull();
});
