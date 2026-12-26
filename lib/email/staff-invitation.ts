import { escapeHtml, type RenderedEmail } from "@/lib/email/templates";
import { renderEmailDetailRows, renderEmailLayout, renderEmailParagraph } from "@/lib/email/layout";
import type { StaffInvitationEmailInput, StaffInvitationLocale } from "@/lib/staff-invitations/types";
import { staffPermissionLabel } from "@/lib/staff-permissions/labels";

const COPY: Record<StaffInvitationLocale, {
  subject: string;
  heading: string;
  introduction: string;
  role: string;
  permissions: string;
  expires: string;
  action: string;
  ignore: string;
}> = {
  en: {
    subject: "Invitation to join the MYLawatan team",
    heading: "You are invited to join the MYLawatan team",
    introduction: "Hello, please review the role, permissions, and expiry below. If everything looks right, use the button to review and accept your invitation.",
    role: "Role",
    permissions: "Permissions",
    expires: "This invitation expires",
    action: "Review and accept invitation",
    ignore: "If you were not expecting this invitation, please do not accept it. You may ignore this email or contact a MYLawatan administrator through an official channel.",
  },
  ms: {
    subject: "Jemputan menyertai pasukan MYLawatan",
    heading: "Anda dijemput menyertai pasukan MYLawatan",
    introduction: "Salam, sila semak peranan, kebenaran dan tarikh tamat tempoh di bawah. Jika semuanya tepat, gunakan butang untuk menyemak dan menerima jemputan.",
    role: "Peranan",
    permissions: "Kebenaran",
    expires: "Jemputan ini tamat tempoh",
    action: "Semak dan terima jemputan",
    ignore: "Jika anda tidak menjangkakan jemputan ini, sila jangan menerimanya. Anda boleh mengabaikan e-mel ini atau menghubungi pentadbir MYLawatan melalui saluran rasmi.",
  },
  "zh-CN": {
    subject: "邀请您加入 MYLawatan 团队",
    heading: "您受邀加入 MYLawatan 团队",
    introduction: "您好，请查看以下角色、权限和邀请有效期限。确认无误后，您可以点击下方按钮查看并接受邀请。",
    role: "角色",
    permissions: "权限",
    expires: "邀请有效至",
    action: "查看并接受邀请",
    ignore: "如果您没有预期收到此邀请，请勿接受。您可以忽略此邮件，或通过 MYLawatan 官方渠道联系管理员确认。",
  },
};

function formatExpiry(expiresAt: string, locale: StaffInvitationLocale): string {
  const localeName = locale === "zh-CN" ? "zh-CN" : locale === "ms" ? "ms-MY" : "en-MY";
  return new Intl.DateTimeFormat(localeName, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date(expiresAt));
}

export function renderStaffInvitationEmail(input: StaffInvitationEmailInput): RenderedEmail {
  const copy = COPY[input.locale];
  const roleName = input.roleName.trim();
  const permissionLabels = input.permissionKeys.map((key) => staffPermissionLabel(input.locale, key));
  const expiry = formatExpiry(input.expiresAt, input.locale);
  const text = [
    copy.heading,
    copy.introduction,
    `${copy.role}: ${roleName}`,
    `${copy.permissions}:`,
    ...permissionLabels.map((label) => `- ${label}`),
    `${copy.expires}: ${expiry}`,
    `${copy.action}: ${input.invitationUrl}`,
    copy.ignore,
  ].join("\n");

  const permissionRowsHtml = permissionLabels
    .map((label, index) => {
      const borderTop = index === 0 ? "" : "border-top:1px solid #eef2f7;";
      return `<tr><td width="16" valign="top" style="padding:8px 0 8px 14px;${borderTop}font-size:14px;line-height:1.5;color:#010066;">&bull;</td><td valign="top" style="padding:8px 14px 8px 6px;${borderTop}font-size:14px;line-height:1.5;color:#0f172a;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(label)}</td></tr>`;
    })
    .join("");

  const permissionsBlockHtml = permissionLabels.length > 0
    ? `<p style="margin:18px 0 8px 0;font-size:13px;font-weight:600;line-height:1.45;color:#5f6e85;">${escapeHtml(copy.permissions)}</p><table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;border-collapse:separate;border-spacing:0;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;">${permissionRowsHtml}</table>`
    : "";

  const bodyHtml = [
    renderEmailParagraph(copy.introduction, { tone: "default" }),
    renderEmailDetailRows([
      { label: copy.role, value: roleName },
      { label: copy.expires, value: expiry },
    ]),
    permissionsBlockHtml,
  ].join("");

  const html = renderEmailLayout({
    lang: input.locale,
    title: copy.heading,
    bodyHtml,
    action: { label: copy.action, url: input.invitationUrl },
    closingHtml: renderEmailParagraph(copy.ignore, { tone: "muted", spacing: "none" }),
  });

  return { subject: copy.subject, html, text };
}
