import { describe, expect, it } from 'vitest';
import en from '@/app/i18n/locales/en/common.json';
import ms from '@/app/i18n/locales/ms/common.json';
import zh from '@/app/i18n/locales/zh-CN/common.json';
import { localizeNotification } from '../localize';
import { STORED_TEXT_KEYS } from '../stored-text';

type Copy = { title: string; body?: string };
const translator = (locale: typeof zh) => (key: string, options: Record<string, unknown> = {}) => {
  const value = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], locale);
  if (typeof value !== 'string') throw new Error(`missing ${key}`);
  return value.replace(/{{(\w+)}}/g, (_match, name: string) => String(options[name]));
};

describe('notices stored as finished English text', () => {
  it('has every text in the three languages', () => {
    for (const locale of [en, ms, zh]) {
      const events = locale.notifications.events as unknown as Record<string, Copy>;
      for (const key of STORED_TEXT_KEYS) expect(events[key]?.title, key).toBeTruthy();
    }
  });

  it('translates a KYC request and a commission with its amount', () => {
    const t = translator(zh);
    expect(localizeNotification({ type: 'kyc_request_info', title: 'Additional KYC information needed', body: 'Additional KYC information is required. Review the request and submit new evidence.' }, t))
      .toEqual({ title: '身份验证需要补充资料', body: '请查看缺少的内容并重新提交。' });
    expect(localizeNotification({ type: 'affiliate_commission_cleared', title: 'Commission available to withdraw', body: 'RM 6.60 is now available to withdraw from your wallet.' }, t).body)
      .toBe('RM 6.60 现在可以从您的钱包提现。');
    expect(localizeNotification({ type: 'affiliate_commission_rejected', title: 'Commission not approved', body: 'A pending commission of RM 0.60 was reviewed and was not approved: Duplicate visitor' }, t).body)
      .toBe('一笔 RM 0.60 的待结算佣金经审核后未获批准：Duplicate visitor');
  });

  it('keeps what a person wrote', () => {
    const t = translator(zh);
    expect(localizeNotification({ type: 'support_reply', title: 'Support replied to your ticket', body: 'Please send a photo.' }, t))
      .toEqual({ title: '客服回复了您的工单', body: 'Please send a photo.' });
    expect(localizeNotification({ type: 'recommendation_rejected', title: 'Recommendation reviewed', body: 'Already listed' }, t).body).toBe('Already listed');
    expect(localizeNotification({ type: 'user_management.suspend', title: 'Account suspended', body: 'Your account has been suspended. Reason: Spam' }, t).body)
      .toBe('您的账号已被暂停。原因：Spam');
  });

  it('leaves an unknown wording untouched', () => {
    const stored = { type: 'kyc_reject', title: 'Something else', body: 'Text' };
    expect(localizeNotification(stored, translator(zh))).toEqual({ title: 'Something else', body: 'Text' });
  });
});
