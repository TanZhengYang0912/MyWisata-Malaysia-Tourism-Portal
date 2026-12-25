import { describe, expect, it } from 'vitest';
import en from '@/app/i18n/locales/en/vendor.json';
import ms from '@/app/i18n/locales/ms/vendor.json';
import zh from '@/app/i18n/locales/zh-CN/vendor.json';
import { walletSystemNoteKey } from '../system-note';

describe('walletSystemNoteKey', () => {
  it('maps the notes written by the settlement functions to a text in every language', () => {
    for (const note of ['Vendor order settlement (held)', 'Vendor settlement clawed back — order refunded', 'Withdrawal reserved — pending review', 'Event promotion fee — 2 day(s)']) {
      const key = walletSystemNoteKey(note);
      expect(key).toMatch(/^ui\.wallet\.systemNote\./);
      const name = key!.split('.').pop() as keyof typeof en.ui.wallet.systemNote;
      for (const texts of [en, ms, zh]) expect(texts.ui.wallet.systemNote[name]).toBeTruthy();
    }
  });

  it('leaves notes typed by staff alone', () => {
    expect(walletSystemNoteKey('Corrected after a call with the shop')).toBeNull();
    expect(walletSystemNoteKey('constructor')).toBeNull();
    expect(walletSystemNoteKey(null)).toBeNull();
  });
});
