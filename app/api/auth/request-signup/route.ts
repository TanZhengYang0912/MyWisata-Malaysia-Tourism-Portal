import nodemailer from 'nodemailer';
import { z } from 'zod';
import { verifyHumanChallenge } from '@/lib/auth/human-verification';
import { safeNext } from '@/lib/auth/safe-next';
import { resolvePublicSiteOrigin } from '@/lib/auth/site-address';
import { getEmailConfig } from '@/lib/email/config';
import { emailTransportTimeouts } from '@/lib/email/delivery';
import { escapeHtml } from '@/lib/email/templates';
import { ensureCustomEmailDeliveryEnabled } from '@/lib/platform/operations-settings';
import { createServiceClient } from '@/lib/supabase/service';
import { apiFail, apiOk, parseBody } from '@/lib/validation/schemas';

export const dynamic = 'force-dynamic';

const schema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(10).max(200),
  captchaToken: z.string().trim().min(1).max(2048),
  locale: z.enum(['en', 'ms', 'zh-CN']).optional(),
  next: z.string().max(2048).optional(),
}).strict();

function parseClientMetadata(headers: Headers) {
  const ua = headers.get('user-agent') ?? '';
  let os = 'Unknown OS';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = 'Unknown browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\//i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  const city = headers.get('x-vercel-ip-city') || headers.get('cf-ipcity') || '';
  const region = headers.get('x-vercel-ip-country-region') || headers.get('cf-region') || '';
  const country = headers.get('x-vercel-ip-country') || headers.get('cf-ipcountry') || '';
  const locationParts = [city, region, country]
    .map((part) => {
      try { return decodeURIComponent(part).trim(); } catch { return part.trim(); }
    })
    .filter(Boolean);
  const location = locationParts.length > 0 ? locationParts.join(', ') : 'Unavailable';

  const date = new Intl.DateTimeFormat('en-MY', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Asia/Kuala_Lumpur',
  }).format(new Date()) + ' (MYT)';

  return { os, browser, location, date };
}

function renderConfirmationEmail(input: {
  email: string;
  token: string;
  actionLink: string;
  siteUrl: string;
  date: string;
  os: string;
  browser: string;
  location: string;
  locale: 'en' | 'ms' | 'zh-CN';
}) {
  const { email, token, actionLink, siteUrl, date, os, browser, location, locale } = input;
  const logoUrl = `${siteUrl}/branding/mylawatan-logo-transparent-white.png`;

  const copy = locale === 'zh-CN'
    ? {
      badge: '账号验证',
      subject: `MYLawatan: ${token} 是您的注册验证码`,
      heading: '确认您的电子邮箱',
      intro: '欢迎加入 MYLawatan！请使用下方 6 位验证码，或点击按钮完成邮箱验证并启用账号：',
      codeHint: '请勿将验证码分享给任何人',
      cta: '安全继续 →',
      detailsTitle: '验证详情（When and where this happened）',
      accountLabel: '账号',
      dateLabel: '时间',
      osLabel: '操作系统',
      browserLabel: '浏览器',
      locationLabel: '大致位置',
      warningTitle: '不是您本人的操作？',
      warningText: '如果这不是您发起的注册，您可以安全忽略此邮件。请勿回复密码、验证码或身份证明文件。',
      supportTitle: '需要客服团队协助？',
      supportBefore: '请联系 ',
      supportOr: ' 或访问 ',
      helpCenter: '帮助中心 →',
      footer: '此邮件由系统自动发送，请勿直接回复。',
    }
    : locale === 'ms'
      ? {
        badge: 'PENGESAHAN',
        subject: `MYLawatan: ${token} ialah kod pengesahan anda`,
        heading: 'Sahkan alamat e-mel anda',
        intro: 'Selamat datang ke MYLawatan! Gunakan kod 6 digit di bawah atau tekan butang untuk mengesahkan e-mel dan melengkapkan pendaftaran anda:',
        codeHint: 'Jangan kongsi kod ini dengan sesiapa',
        cta: 'Teruskan dengan selamat →',
        detailsTitle: 'Bila dan di mana ini berlaku',
        accountLabel: 'Akaun',
        dateLabel: 'Tarikh',
        osLabel: 'Sistem operasi',
        browserLabel: 'Pelayar',
        locationLabel: 'Lokasi anggaran',
        warningTitle: 'Bukan anda yang melakukan ini?',
        warningText: 'Abaikan e-mel ini jika anda tidak mendaftar. Jangan balas dengan kata laluan, kod pengesahan, atau dokumen pengenalan.',
        supportTitle: 'Perlukan bantuan pasukan sokongan?',
        supportBefore: 'Hubungi ',
        supportOr: ' atau layari ',
        helpCenter: 'Pusat Bantuan →',
        footer: 'E-mel ini dihantar secara automatik, sila jangan balas terus.',
      }
      : {
        badge: 'VERIFICATION',
        subject: `MYLawatan: ${token} is your verification code`,
        heading: 'Confirm your email address',
        intro: 'Welcome to MYLawatan! Enter the 6-digit code below or continue securely with the button to verify your email and finish signing up:',
        codeHint: 'Do not share this code with anyone',
        cta: 'Continue securely →',
        detailsTitle: 'When and where this happened',
        accountLabel: 'Account',
        dateLabel: 'Date',
        osLabel: 'Operating System',
        browserLabel: 'Browser',
        locationLabel: 'Approximate Location',
        warningTitle: 'Didn’t sign up?',
        warningText: 'If you did not create an account, you can safely ignore this email. Never reply with passwords, verification codes, or identity documents.',
        supportTitle: 'Need help from our Support Team?',
        supportBefore: 'Contact ',
        supportOr: ' or visit our ',
        helpCenter: 'Help Center →',
        footer: 'Please do not reply directly to this automated verification email.',
      };

  const html = `<!doctype html>
<html lang="${locale}">
<head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1.0" /><title>${escapeHtml(copy.heading)}</title></head>
<body style="margin:0;padding:0;background-color:#eef2f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#eef2f7;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border-radius:16px;border:1px solid #dbe2ec;overflow:hidden;">
          <tr>
            <td style="background-color:#0b1957;padding:22px 32px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td>
                    <img src="${escapeHtml(logoUrl)}" alt="MYLawatan" height="32" style="display:block;height:32px;width:auto;border:0;" />
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;padding:4px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);font-size:10px;font-weight:700;color:#f4b900;letter-spacing:0.06em;">${escapeHtml(copy.badge)}</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px 18px;">
              <h1 style="margin:0 0 10px;font-size:22px;font-weight:800;color:#0f172a;">${escapeHtml(copy.heading)}</h1>
              <p style="margin:0;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(copy.intro)}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px 16px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;border:1px solid #cbd5e1;border-radius:14px;">
                <tr>
                  <td align="center" style="padding:20px;">
                    <div style="font-family:'SFMono-Regular',Consolas,Menlo,monospace;font-size:32px;font-weight:800;letter-spacing:0.28em;color:#0b1957;padding-left:0.28em;">${escapeHtml(token)}</div>
                    <div style="font-size:12px;color:#64748b;margin-top:10px;">${escapeHtml(copy.codeHint)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:0 32px 26px;">
              <a href="${escapeHtml(actionLink)}" style="display:inline-block;padding:13px 30px;background-color:#0b1957;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;border-radius:10px;">${escapeHtml(copy.cta)}</a>
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px 22px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px 18px;">
                <tr>
                  <td>
                    <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:8px;">${escapeHtml(copy.detailsTitle)}</div>
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="font-size:13px;line-height:1.65;color:#475569;">
                      <tr><td width="155" style="font-weight:600;color:#334155;">${escapeHtml(copy.accountLabel)}:</td><td>${escapeHtml(email)}</td></tr>
                      <tr><td style="font-weight:600;color:#334155;">${escapeHtml(copy.dateLabel)}:</td><td>${escapeHtml(date)}</td></tr>
                      <tr><td style="font-weight:600;color:#334155;">${escapeHtml(copy.osLabel)}:</td><td>${escapeHtml(os)}</td></tr>
                      <tr><td style="font-weight:600;color:#334155;">${escapeHtml(copy.browserLabel)}:</td><td>${escapeHtml(browser)}</td></tr>
                      <tr><td style="font-weight:600;color:#334155;">${escapeHtml(copy.locationLabel)}:</td><td>${escapeHtml(location)}</td></tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px 22px;font-size:13px;line-height:1.6;color:#475569;">
              <strong style="color:#0f172a;">${escapeHtml(copy.warningTitle)}</strong><br />
              ${escapeHtml(copy.warningText)}
            </td>
          </tr>
          <tr>
            <td style="padding:0 32px 28px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#fffbeb;border:1px solid #fde68a;border-radius:12px;">
                <tr>
                  <td style="padding:16px 18px;">
                    <div style="font-size:13px;font-weight:700;color:#92400e;margin-bottom:4px;">${escapeHtml(copy.supportTitle)}</div>
                    <div style="font-size:13px;color:#78350f;line-height:1.55;">
                      ${escapeHtml(copy.supportBefore)}<a href="mailto:mywisatamalaysia@gmail.com" style="color:#0b1957;font-weight:700;text-decoration:none;">mywisatamalaysia@gmail.com</a>${escapeHtml(copy.supportOr)}<a href="${escapeHtml(siteUrl)}/help" style="color:#0b1957;font-weight:700;text-decoration:none;">${escapeHtml(copy.helpCenter)}</a>
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;margin-top:16px;">
          <tr>
            <td align="center" style="font-size:11px;line-height:1.6;color:#94a3b8;">
              &copy; 2026 MYLawatan &middot; Powered by MES EVENT MANAGEMENT<br />${escapeHtml(copy.footer)}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `${copy.heading}\n\n${copy.intro}\n\n${token}\n${actionLink}\n\n${copy.detailsTitle}:\n${copy.accountLabel}: ${email}\n${copy.dateLabel}: ${date}\n${copy.osLabel}: ${os}\n${copy.browserLabel}: ${browser}\n${copy.locationLabel}: ${location}\n\n${copy.warningTitle}\n${copy.warningText}\n\n${copy.supportTitle}\nmywisatamalaysia@gmail.com | ${siteUrl}/help`;

  return { subject: copy.subject, html, text };
}

export async function POST(request: Request) {
  const parsed = await parseBody(request, schema);
  if (!parsed.ok) return parsed.response;

  const challenge = await verifyHumanChallenge(parsed.data.captchaToken, 'login');
  if (!challenge.ok) return apiFail(challenge.code, 'Complete the security check and try again.', challenge.status);

  let origin: string;
  try {
    origin = resolvePublicSiteOrigin(new URL(request.url));
  } catch {
    return apiFail('SIGNUP_START_FAILED', 'Account registration could not be started.', 502);
  }

  const locale = parsed.data.locale ?? 'en';
  const next = safeNext(parsed.data.next ?? '/customer');
  const admin = createServiceClient();
  const { data, error } = await admin.auth.admin.generateLink({
    type: 'signup',
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { preferred_locale: locale },
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  });

  // Always return generic success to avoid leaking whether an email exists.
  const token = data?.properties?.email_otp;
  const actionLink = data?.properties?.action_link;
  if (error || !token || !actionLink) {
    return apiOk({ sent: true });
  }

  const meta = parseClientMetadata(request.headers);
  const rendered = renderConfirmationEmail({
    email: parsed.data.email,
    token,
    actionLink,
    siteUrl: origin,
    date: meta.date,
    os: meta.os,
    browser: meta.browser,
    location: meta.location,
    locale,
  });

  try {
    await ensureCustomEmailDeliveryEnabled();
    const config = getEmailConfig();
    const transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465,
      auth: { user: config.user, pass: config.pass },
      ...emailTransportTimeouts,
    });
    try {
      const result = await transport.sendMail({
        from: config.from,
        to: parsed.data.email,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
      });
      if (!result.accepted?.length || result.rejected?.length) {
        return apiFail('EMAIL_SEND_FAILED', 'Verification email could not be sent.', 502);
      }
    } finally {
      transport.close();
    }
  } catch {
    return apiFail('EMAIL_SEND_FAILED', 'Verification email could not be sent.', 502);
  }

  return apiOk({ sent: true });
}
