import { escapeHtml } from '@/lib/email/templates';
import { renderEmailDetailRows, renderEmailLayout, renderEmailParagraph } from '@/lib/email/layout';
import nodemailer from 'nodemailer';
import { getEmailConfig } from '@/lib/email/config';
import { classifyEmailDeliveryError, emailTransportTimeouts, type EmailDelivery } from '@/lib/email/delivery';
import { generateReceiptPdf, type ReceiptData } from '@/lib/pdf/receipt';
import { emailCopy, emailLocale } from './copy';
import { formatMYR } from '@/lib/i18n/format';
import type { AppLocale } from '@/lib/i18n/locale';
import { ensureCustomEmailDeliveryEnabled } from '@/lib/platform/operations-settings';

export type OrderReceiptPayload = ReceiptData & { recipientEmail: string; locale?: AppLocale; accessUrl?: string; /** A guest's link opens the order without signing in, so it expires. */ isPrivateLink?: boolean; delivery?: EmailDelivery };

function redactError(error: unknown): Error {
  const message = error instanceof Error ? error.message : 'Unknown SMTP error';
  return new Error(message.replace(/(?:password|pass|token|secret|auth)=[^\s]+/gi, '$1=[redacted]'));
}

export async function sendOrderReceiptEmail(payload: OrderReceiptPayload): Promise<{ id: string }> {
  if (!payload.delivery) await ensureCustomEmailDeliveryEnabled();
  const pdfBuffer = await generateReceiptPdf(payload);

  const copy = emailCopy(payload.locale);
  const orderRef = payload.orderReference ?? payload.orderId;
  const subject = `${copy.receiptSubject} – ${orderRef}`;

  const itemRowsHtml = payload.items.map((item) => {
    const subLines = [item.variantLabel, item.details]
      .filter((line): line is string => Boolean(line))
      .map((line) => escapeHtml(line))
      .join('<br />');
    return `<tr>
      <td valign="top" style="padding:12px 10px 12px 0;border-bottom:1px solid #eef2f7;font-size:14px;line-height:1.45;color:#0f172a;font-weight:600;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(item.activityName)}${subLines ? `<div style="margin-top:3px;font-size:12px;line-height:1.45;font-weight:400;color:#5f6e85;">${subLines}</div>` : ''}</td>
      <td valign="top" align="right" style="padding:12px 10px;border-bottom:1px solid #eef2f7;font-size:14px;line-height:1.45;color:#334155;white-space:nowrap;">${escapeHtml(String(item.qty))}</td>
      <td valign="top" align="right" style="padding:12px 0 12px 10px;border-bottom:1px solid #eef2f7;font-size:14px;line-height:1.45;color:#0f172a;font-weight:500;white-space:nowrap;">${escapeHtml(formatMYR(item.unitPrice * item.qty))}</td>
    </tr>`;
  }).join('');

  const discountRowHtml = payload.discount > 0
    ? `<tr>
      <td colspan="2" align="right" style="padding:10px 10px 6px 0;font-size:13px;line-height:1.45;color:#5f6e85;">${escapeHtml(copy.discount)}${payload.voucherCode ? ` (${escapeHtml(payload.voucherCode)})` : ''}</td>
      <td align="right" style="padding:10px 0 6px 10px;font-size:13px;line-height:1.45;color:#334155;white-space:nowrap;">&minus;${escapeHtml(formatMYR(payload.discount))}</td>
    </tr>`
    : '';

  const receiptBodyHtml = [
    renderEmailParagraph(`${copy.greeting} ${payload.recipientName},`, { tone: 'lead' }),
    renderEmailParagraph(copy.receiptIntro, { tone: 'default' }),
    renderEmailDetailRows([{ label: copy.orderId, value: orderRef }]),
    `<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;border-collapse:collapse;margin:18px 0 4px 0;">
      <tr>
        <th align="left" style="padding:0 10px 10px 0;border-bottom:1px solid #cbd5e1;font-size:12px;font-weight:600;color:#5f6e85;">${escapeHtml(copy.activity)}</th>
        <th align="right" style="padding:0 10px 10px 10px;border-bottom:1px solid #cbd5e1;font-size:12px;font-weight:600;color:#5f6e85;white-space:nowrap;">${escapeHtml(copy.quantity)}</th>
        <th align="right" style="padding:0 0 10px 10px;border-bottom:1px solid #cbd5e1;font-size:12px;font-weight:600;color:#5f6e85;white-space:nowrap;">${escapeHtml(copy.amount)}</th>
      </tr>
      ${itemRowsHtml}
      ${discountRowHtml}
      <tr>
        <td colspan="2" align="right" style="padding:14px 10px 0 0;border-top:1px solid #cbd5e1;font-size:15px;font-weight:700;color:#0f172a;">${escapeHtml(copy.total)}</td>
        <td align="right" style="padding:14px 0 0 10px;border-top:1px solid #cbd5e1;font-size:16px;font-weight:700;color:#010066;white-space:nowrap;">${escapeHtml(formatMYR(payload.total))}</td>
      </tr>
    </table>`,
  ].join('');

  const closingHtml = [
    renderEmailParagraph(copy.questions, { tone: 'muted', spacing: 'tight' }),
    renderEmailParagraph(copy.seeYou, { tone: 'muted', spacing: 'none' }),
  ].join('');

  const html = renderEmailLayout({
    lang: emailLocale(payload.locale),
    title: copy.confirmed,
    bodyHtml: receiptBodyHtml,
    action: payload.accessUrl
      ? {
          label: copy.viewOrder,
          url: payload.accessUrl,
          note: payload.isPrivateLink ? copy.privateLink : undefined,
        }
      : undefined,
    closingHtml,
  });

  const text = [
    `${copy.confirmed} – ${copy.orderId} ${orderRef}`,
    '',
    `${copy.greeting} ${payload.recipientName},`,
    copy.receiptIntro,
    '',
    ...payload.items.map(i => `• ${i.activityName} (${i.variantLabel}) x${i.qty}: ${formatMYR(i.unitPrice * i.qty)}${i.details ? `\n  ${i.details}` : ''}`),
    payload.discount > 0 ? `${copy.discount}: −${formatMYR(payload.discount)}` : '',
    `${copy.total}: ${formatMYR(payload.total)}`,
    '',
    `${copy.orderId}: ${orderRef}`,
    payload.accessUrl ? `${copy.viewOrder}: ${payload.accessUrl}` : "",
  ].filter(line => line !== undefined).join('\n');

  const config = getEmailConfig();
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: { user: config.user, pass: config.pass },
    ...emailTransportTimeouts,
  });

  let attempted = false;
  try {
    await payload.delivery?.beforeSend();
    attempted = true;
    const result = await transport.sendMail({
      from: config.from,
      to: payload.recipientEmail,
      subject,
      text,
      html,
      attachments: [
        { filename: `receipt-${orderRef}.pdf`, content: pdfBuffer, contentType: 'application/pdf' },
      ],
      ...(payload.delivery ? { messageId: payload.delivery.messageId } : {}),
    });
    if (!result.accepted?.length || result.rejected?.length) throw new Error('email_delivery_not_confirmed');
    return { id: result.messageId };
  } catch (error) {
    if (payload.delivery) throw classifyEmailDeliveryError(error, attempted);
    throw redactError(error);
  } finally {
    transport.close();
  }
}
