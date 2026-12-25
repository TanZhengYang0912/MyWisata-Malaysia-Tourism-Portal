import { emailCopy, emailLocale, emailTime } from "@/lib/email/copy";
import { renderSystemEmail, type RenderedEmail } from "@/lib/email/templates";
import type { AppLocale } from "@/lib/i18n/locale";

export interface OutletManagerInvitationEmailInput {
  outletName: string;
  inviteUrl: string;
  expiresAt: string;
  locale?: AppLocale;
}

const COPY: Record<AppLocale, { subject: string; introduction: (outlet: string) => string; instructions: string; expires: string; ignore: string; action: string }> = {
  en: {
    subject: "MYLawatan outlet manager invitation",
    introduction: (outlet) => `You have been invited to manage ${outlet} on MYLawatan.`,
    instructions: "Sign in or register with this email address, then accept the invitation.",
    expires: "This invitation expires",
    ignore: "If you were not expecting this invitation, you can ignore this email.",
    action: "Review invitation",
  },
  "zh-CN": {
    subject: "MYLawatan 门店经理邀请",
    introduction: (outlet) => `您受邀在 MYLawatan 管理 ${outlet}。`,
    instructions: "请用此邮箱登录或注册，然后接受邀请。",
    expires: "邀请有效至",
    ignore: "如果您没有预期收到此邀请，可以忽略此邮件。",
    action: "查看邀请",
  },
  ms: {
    subject: "Jemputan pengurus cawangan MYLawatan",
    introduction: (outlet) => `Anda dijemput untuk mengurus ${outlet} di MYLawatan.`,
    instructions: "Log masuk atau daftar dengan alamat e-mel ini, kemudian terima jemputan.",
    expires: "Jemputan ini tamat tempoh",
    ignore: "Jika anda tidak menjangkakan jemputan ini, anda boleh mengabaikan e-mel ini.",
    action: "Semak jemputan",
  },
};

export function renderOutletManagerInvitationEmail(input: OutletManagerInvitationEmailInput): RenderedEmail {
  const locale = emailLocale(input.locale);
  const copy = COPY[locale];
  return renderSystemEmail(locale, copy.subject, [
    copy.introduction(input.outletName),
    copy.instructions,
    `${copy.expires}: ${emailTime(input.expiresAt, locale)} (${emailCopy(locale).malaysiaTime})`,
    copy.ignore,
  ], { label: copy.action, url: input.inviteUrl });
}
