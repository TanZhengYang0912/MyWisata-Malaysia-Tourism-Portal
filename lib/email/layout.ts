import { resolvePaymentAppUrl } from '@/lib/payments/app-url';

export type EmailAction = {
  label: string;
  url: string;
  note?: string;
};

export type EmailDetailRow = {
  label: string;
  value: string;
};

export type EmailLayoutOptions = {
  lang: string;
  title: string;
  /** Pre-escaped HTML blocks rendered inside the main content column. */
  bodyHtml: string;
  /** Optional single primary CTA button and optional helper note beneath it. */
  action?: EmailAction;
  /** Optional pre-escaped quiet notes rendered below the CTA inside the card. */
  closingHtml?: string;
};

const BRAND_NAVY = '#010066';
const BRAND_GOLD = '#FFCC00';
const INK_PRIMARY = '#0f172a';
const INK_BODY = '#334155';
const INK_MUTED = '#5f6e85';
const SURFACE_PAGE = '#f7faff';
const SURFACE_CARD = '#ffffff';
const SURFACE_TINT = '#f7faff';
const BORDER_SUBTLE = '#e2e8f0';
const BORDER_DIVIDER = '#eef2f7';
const FONT_STACK = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SUPPORT_EMAIL = 'support@mylawatan.my';

export function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character);
}

function resolveBrandLogoUrl(): string | null {
  try {
    const baseUrl = resolvePaymentAppUrl().replace(/\/+$/, '');
    return `${baseUrl}/branding/mylawatan-logo-transparent.png`;
  } catch {
    return null;
  }
}

export function renderEmailParagraph(
  text: string,
  options: { tone?: 'default' | 'lead' | 'muted'; spacing?: 'tight' | 'normal' | 'none' } = {},
): string {
  const { tone = 'default', spacing = 'normal' } = options;
  const color = tone === 'muted' ? INK_MUTED : tone === 'lead' ? INK_PRIMARY : INK_BODY;
  const fontSize = tone === 'muted' ? '13px' : '15px';
  const lineHeight = tone === 'muted' ? '1.55' : '1.6';
  const marginBottom = spacing === 'none' ? '0' : spacing === 'tight' ? '8px' : '12px';
  return `<p style="margin:0 0 ${marginBottom} 0;font-size:${fontSize};line-height:${lineHeight};color:${color};">${escapeHtml(text)}</p>`;
}

export function renderEmailDetailRows(rows: EmailDetailRow[]): string {
  if (rows.length === 0) return '';
  const renderedRows = rows.map((row, index) => {
    const borderTop = index === 0 ? '' : `border-top:1px solid ${BORDER_DIVIDER};`;
    return `<tr><td width="38%" valign="top" style="padding:10px 12px 10px 14px;${borderTop}font-size:13px;line-height:1.5;color:${INK_MUTED};font-weight:500;">${escapeHtml(row.label)}</td><td width="62%" valign="top" style="padding:10px 14px 10px 0;${borderTop}font-size:14px;line-height:1.5;color:${INK_PRIMARY};font-weight:600;overflow-wrap:anywhere;word-break:break-word;">${escapeHtml(row.value)}</td></tr>`;
  }).join('');

  return `<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;border-collapse:separate;border-spacing:0;margin:16px 0;background-color:${SURFACE_TINT};border:1px solid ${BORDER_SUBTLE};border-radius:10px;">${renderedRows}</table>`;
}

/**
 * Split plain detail lines such as "Amount: RM25.00" or "金额：RM25.00" into
 * label/value rows when the prefix is a short label rather than prose.
 */
export function splitEmailDetailLine(line: string): EmailDetailRow | null {
  const trimmed = line.trim();
  const asciiIndex = trimmed.indexOf(': ');
  const fullWidthIndex = trimmed.indexOf('：');

  let splitIndex = -1;
  let separatorLength = 0;

  if (asciiIndex !== -1 && (fullWidthIndex === -1 || asciiIndex < fullWidthIndex)) {
    splitIndex = asciiIndex;
    separatorLength = 2;
  } else if (fullWidthIndex !== -1) {
    splitIndex = fullWidthIndex;
    separatorLength = 1;
  }

  if (splitIndex <= 0) return null;

  const label = trimmed.slice(0, splitIndex).trim();
  const value = trimmed.slice(splitIndex + separatorLength).trim();
  if (!label || !value) return null;
  if (label.length > 28) return null;
  if (/[.!?。！？,]/.test(label)) return null;
  // Avoid turning full Chinese prose sentences (which end with a full stop) into table labels.
  if (separatorLength === 1 && (label.length > 8 || value.endsWith('。'))) return null;

  return { label, value };
}

export function renderEmailLines(
  lines: string[],
  options: { splitTrailingAfterDetails?: boolean } = {},
): { bodyHtml: string; closingHtml: string } {
  const nonEmpty = lines.filter(Boolean);
  if (nonEmpty.length === 0) return { bodyHtml: '', closingHtml: '' };

  const blocks: Array<{ kind: 'paragraph'; text: string } | { kind: 'details'; rows: EmailDetailRow[] }> = [];
  for (const line of nonEmpty) {
    const detail = splitEmailDetailLine(line);
    if (detail) {
      const previous = blocks[blocks.length - 1];
      if (previous && previous.kind === 'details') {
        previous.rows.push(detail);
      } else {
        blocks.push({ kind: 'details', rows: [detail] });
      }
    } else {
      blocks.push({ kind: 'paragraph', text: line });
    }
  }

  let lastDetailIndex = -1;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (blocks[index].kind === 'details') {
      lastDetailIndex = index;
      break;
    }
  }

  const shouldSplitClosing = Boolean(
    options.splitTrailingAfterDetails && lastDetailIndex !== -1 && lastDetailIndex < blocks.length - 1,
  );
  const mainBlocks = shouldSplitClosing ? blocks.slice(0, lastDetailIndex + 1) : blocks;
  const closingBlocks = shouldSplitClosing ? blocks.slice(lastDetailIndex + 1) : [];

  let seenDetails = false;
  const bodyHtml = mainBlocks.map((block, index) => {
    const isLast = index === mainBlocks.length - 1;
    if (block.kind === 'details') {
      seenDetails = true;
      return renderEmailDetailRows(block.rows);
    }
    const tone = seenDetails ? 'muted' : index === 0 ? 'lead' : 'default';
    return renderEmailParagraph(block.text, { tone, spacing: isLast ? 'none' : 'normal' });
  }).join('');

  const closingHtml = closingBlocks.map((block, index) => {
    const isLast = index === closingBlocks.length - 1;
    if (block.kind === 'details') return renderEmailDetailRows(block.rows);
    return renderEmailParagraph(block.text, { tone: 'muted', spacing: isLast ? 'none' : 'tight' });
  }).join('');

  return { bodyHtml, closingHtml };
}

function renderBrandHeader(): string {
  const logoUrl = resolveBrandLogoUrl();
  if (logoUrl) {
    return `<img src="${escapeHtml(logoUrl)}" alt="MYLawatan" width="180" height="26" style="display:block;height:26px;width:auto;max-width:100%;border:0;" />`;
  }
  return `<span style="display:inline-block;font-size:18px;font-weight:700;letter-spacing:-0.01em;line-height:1.2;color:${BRAND_NAVY};">MYLawatan</span>`;
}

function renderPrimaryAction(action: EmailAction): string {
  const buttonHtml = `<table cellpadding="0" cellspacing="0" border="0" role="presentation" style="margin:22px 0 0 0;"><tr><td style="border-radius:8px;background-color:${BRAND_NAVY};"><a href="${escapeHtml(action.url)}" rel="noreferrer" style="display:inline-block;padding:11px 20px;font-size:14px;font-weight:600;line-height:1.4;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(action.label)}</a></td></tr></table>`;
  if (!action.note) return buttonHtml;
  return `${buttonHtml}<p style="margin:10px 0 0 0;font-size:12px;line-height:1.5;color:${INK_MUTED};">${escapeHtml(action.note)}</p>`;
}

export function renderEmailLayout(options: EmailLayoutOptions): string {
  const { lang, title, bodyHtml, action, closingHtml } = options;
  const actionHtml = action ? renderPrimaryAction(action) : '';
  const closingSection = closingHtml
    ? `<div style="margin:22px 0 0 0;padding:16px 0 0 0;border-top:1px solid ${BORDER_DIVIDER};">${closingHtml}</div>`
    : '';

  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(lang)}">`,
    '<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>',
    `<body style="margin:0;padding:0;background-color:${SURFACE_PAGE};color:${INK_PRIMARY};font-family:${FONT_STACK};line-height:1.55;overflow-wrap:anywhere;word-break:break-word;">`,
    `<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;border-collapse:collapse;background-color:${SURFACE_PAGE};margin:0;padding:0;">`,
    '<tr>',
    '<td align="center" style="padding:28px 14px;">',
    '<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse;">',
    '<tr>',
    `<td style="background-color:${SURFACE_CARD};border:1px solid ${BORDER_SUBTLE};border-radius:12px;overflow:hidden;">`,
    '<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;border-collapse:collapse;">',
    `<tr><td style="height:3px;line-height:3px;font-size:0;background-color:${BRAND_GOLD};">&nbsp;</td></tr>`,
    `<tr><td style="padding:22px 24px 18px 24px;border-bottom:1px solid ${BORDER_DIVIDER};">${renderBrandHeader()}</td></tr>`,
    '<tr>',
    '<td style="padding:26px 24px 28px 24px;">',
    `<h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.35;font-weight:700;color:${INK_PRIMARY};letter-spacing:-0.01em;">${escapeHtml(title)}</h1>`,
    bodyHtml,
    actionHtml,
    closingSection,
    '</td>',
    '</tr>',
    '</table>',
    '</td>',
    '</tr>',
    '<tr>',
    '<td style="padding:16px 4px 4px 4px;">',
    `<p style="margin:0;font-size:12px;line-height:1.5;color:${INK_MUTED};">MYLawatan &middot; <a href="mailto:${SUPPORT_EMAIL}" style="color:${INK_MUTED};text-decoration:underline;">${SUPPORT_EMAIL}</a></p>`,
    '</td>',
    '</tr>',
    '</table>',
    '</td>',
    '</tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('');
}
