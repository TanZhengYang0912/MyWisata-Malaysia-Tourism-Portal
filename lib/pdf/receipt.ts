import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { AppLocale } from '@/lib/i18n/locale';
import { emailCopy, emailTime, emailPaymentMethod } from '@/lib/email/copy';
import { formatMYR } from '@/lib/i18n/format';
import { registerPdfFonts } from '@/lib/pdf/font';

export type ReceiptItem = {
  activityName: string;
  variantLabel: string;
  /** Where and when, for a booking or collection. */
  details?: string;
  unitPrice: number;
  qty: number;
};

export type ReceiptData = {
  locale?: AppLocale;
  orderId: string;
  orderReference?: string;
  recipientName: string;
  createdAt: string;
  paymentMethod: string;
  items: ReceiptItem[];
  subtotal: number;
  discount: number;
  total: number;
  voucherCode?: string;
};

const COLORS = {
  navy: '#010066',
  gold: '#FFCC00',
  ink: '#0f172a',
  body: '#334155',
  muted: '#5f6e85',
  tint: '#f7faff',
  border: '#e2e8f0',
  ruleStrong: '#cbd5e1',
} as const;

const PAGE_LEFT = 48;
const PAGE_RIGHT = 547;
const CONTENT_WIDTH = PAGE_RIGHT - PAGE_LEFT; // 499pt on A4 (595.28pt)
const CONTENT_BOTTOM = 746;
const FOOTER_RULE_Y = 764;
const LOGO_PATH = path.join(process.cwd(), 'public', 'branding', 'mylawatan-logo-transparent.png');

const COLUMNS = {
  item: { x: PAGE_LEFT, width: 192, align: 'left' as const },
  variant: { x: 248, width: 112, align: 'left' as const },
  qty: { x: 366, width: 34, align: 'right' as const },
  price: { x: 406, width: 66, align: 'right' as const },
  total: { x: 478, width: 69, align: 'right' as const },
} as const;

export function generateReceiptPdf(data: ReceiptData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const copy = emailCopy(data.locale);
    const orderRef = data.orderReference ?? data.orderId;
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 48, bottom: 36, left: PAGE_LEFT, right: PAGE_LEFT },
    });
    // Embed CJK glyphs for Chinese copy and Chinese names in any language.
    const { regular, bold } = registerPdfFonts(doc, data.locale ?? 'en', JSON.stringify(data), 'Receipt');
    const chunks: Buffer[] = [];
    const hasLogo = fs.existsSync(LOGO_PATH);

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const measureText = (text: string, font: string, fontSize: number, width: number): number => {
      doc.font(font).fontSize(fontSize);
      return doc.heightOfString(text || ' ', { width });
    };

    const drawTopAccent = () => {
      doc.save();
      doc.rect(0, 0, doc.page.width, 3).fill(COLORS.gold);
      doc.restore();
    };

    const drawLogoOrWordmark = (x: number, y: number, maxWidth: number, maxHeight: number): number => {
      if (hasLogo) {
        try {
          doc.image(LOGO_PATH, x, y, { fit: [maxWidth, maxHeight] });
          return maxHeight;
        } catch {
          // Fall back to a plain navy wordmark if the PNG cannot be decoded.
        }
      }
      doc.font(bold).fontSize(17).fillColor(COLORS.navy).text('MYLawatan', x, y + 2, { width: maxWidth });
      return maxHeight;
    };

    const drawFirstPageHeader = (): number => {
      drawTopAccent();
      const topY = 34;
      const logoHeight = drawLogoOrWordmark(PAGE_LEFT, topY + 2, 200, 28);

      const titleWidth = 250;
      const titleX = PAGE_RIGHT - titleWidth;
      const titleH = measureText(copy.receipt, bold, 18, titleWidth);
      doc.font(bold).fontSize(18).fillColor(COLORS.navy).text(copy.receipt, titleX, topY, {
        width: titleWidth,
        align: 'right',
      });

      const refY = topY + titleH + 2;
      const refH = measureText(orderRef, regular, 9.5, titleWidth);
      doc.font(regular).fontSize(9.5).fillColor(COLORS.muted).text(orderRef, titleX, refY, {
        width: titleWidth,
        align: 'right',
      });

      const headerBottom = Math.max(topY + logoHeight + 4, refY + refH) + 14;
      doc.moveTo(PAGE_LEFT, headerBottom).lineTo(PAGE_RIGHT, headerBottom).lineWidth(0.75).strokeColor(COLORS.border).stroke();
      return headerBottom + 16;
    };

    const drawContinuationHeader = (): number => {
      drawTopAccent();
      const topY = 28;
      drawLogoOrWordmark(PAGE_LEFT, topY, 150, 20);
      doc.font(regular).fontSize(9).fillColor(COLORS.muted).text(`${copy.receipt} · ${orderRef}`, 220, topY + 5, {
        width: PAGE_RIGHT - 220,
        align: 'right',
      });
      const dividerY = topY + 28;
      doc.moveTo(PAGE_LEFT, dividerY).lineTo(PAGE_RIGHT, dividerY).lineWidth(0.75).strokeColor(COLORS.border).stroke();
      return dividerY + 14;
    };

    const drawMetadataCard = (startY: number): number => {
      const padX = 14;
      const padY = 12;
      const colGap = 20;
      const colWidth = (CONTENT_WIDTH - padX * 2 - colGap) / 2;
      const leftColX = PAGE_LEFT + padX;
      const rightColX = leftColX + colWidth + colGap;

      const dateValue = emailTime(data.createdAt, data.locale);
      const paymentValue = emailPaymentMethod(data.paymentMethod, data.locale);

      const labelGap = 2;
      const rowGap = 10;

      const r1LeftH = measureText(copy.orderId, regular, 8.5, colWidth) + labelGap + measureText(orderRef, bold, 9.5, colWidth);
      const r1RightH = measureText(copy.date, regular, 8.5, colWidth) + labelGap + measureText(dateValue, regular, 9.5, colWidth);
      const row1H = Math.max(r1LeftH, r1RightH);

      const r2LeftH = measureText(copy.customer, regular, 8.5, colWidth) + labelGap + measureText(data.recipientName, bold, 9.5, colWidth);
      const r2RightH = measureText(copy.payment, regular, 8.5, colWidth) + labelGap + measureText(paymentValue, regular, 9.5, colWidth);
      const row2H = Math.max(r2LeftH, r2RightH);

      const cardHeight = padY * 2 + row1H + rowGap + row2H;

      doc.save();
      doc.roundedRect(PAGE_LEFT, startY, CONTENT_WIDTH, cardHeight, 6).fillAndStroke(COLORS.tint, COLORS.border);
      doc.restore();

      const drawField = (x: number, y: number, label: string, value: string, valueFont: string) => {
        const labelH = measureText(label, regular, 8.5, colWidth);
        doc.font(regular).fontSize(8.5).fillColor(COLORS.muted).text(label, x, y, { width: colWidth });
        doc.font(valueFont).fontSize(9.5).fillColor(COLORS.ink).text(value, x, y + labelH + labelGap, { width: colWidth });
      };

      const row1Y = startY + padY;
      drawField(leftColX, row1Y, copy.orderId, orderRef, bold);
      drawField(rightColX, row1Y, copy.date, dateValue, regular);

      const row2Y = row1Y + row1H + rowGap;
      drawField(leftColX, row2Y, copy.customer, data.recipientName, bold);
      drawField(rightColX, row2Y, copy.payment, paymentValue, regular);

      return startY + cardHeight + 20;
    };

    const drawTableHeader = (startY: number): number => {
      const headers = [
        [copy.activity, COLUMNS.item.x, COLUMNS.item.width, COLUMNS.item.align],
        [copy.variant, COLUMNS.variant.x, COLUMNS.variant.width, COLUMNS.variant.align],
        [copy.quantity, COLUMNS.qty.x, COLUMNS.qty.width, COLUMNS.qty.align],
        [copy.unitPrice, COLUMNS.price.x, COLUMNS.price.width, COLUMNS.price.align],
        [copy.total, COLUMNS.total.x, COLUMNS.total.width, COLUMNS.total.align],
      ] as const;

      let textHeight = 0;
      for (const [label, , width] of headers) {
        textHeight = Math.max(textHeight, measureText(label, bold, 8.5, width));
      }

      const padY = 8;
      const bandHeight = textHeight + padY * 2;

      doc.save();
      doc.rect(PAGE_LEFT, startY, CONTENT_WIDTH, bandHeight).fill(COLORS.tint);
      doc.restore();

      doc.moveTo(PAGE_LEFT, startY).lineTo(PAGE_RIGHT, startY).lineWidth(0.75).strokeColor(COLORS.border).stroke();
      doc.moveTo(PAGE_LEFT, startY + bandHeight).lineTo(PAGE_RIGHT, startY + bandHeight).lineWidth(0.75).strokeColor(COLORS.ruleStrong).stroke();

      for (const [label, x, width, align] of headers) {
        doc.font(bold).fontSize(8.5).fillColor(COLORS.muted).text(label, x, startY + padY, { width, align });
      }

      return startY + bandHeight;
    };

    const drawPageFooter = (includeClosingCopy: boolean) => {
      doc.moveTo(PAGE_LEFT, FOOTER_RULE_Y).lineTo(PAGE_RIGHT, FOOTER_RULE_Y).lineWidth(0.5).strokeColor(COLORS.border).stroke();
      if (includeClosingCopy) {
        doc.font(regular).fontSize(8.5).fillColor(COLORS.muted).text(copy.thanks, PAGE_LEFT, FOOTER_RULE_Y + 10, {
          width: CONTENT_WIDTH,
          lineBreak: false,
        });
        doc.font(regular).fontSize(8.5).fillColor(COLORS.muted).text(copy.questions, PAGE_LEFT, FOOTER_RULE_Y + 23, {
          width: CONTENT_WIDTH,
          lineBreak: false,
        });
      } else {
        doc.font(regular).fontSize(8.5).fillColor(COLORS.muted).text(`MYLawatan · ${orderRef}`, PAGE_LEFT, FOOTER_RULE_Y + 10, {
          width: CONTENT_WIDTH,
          lineBreak: false,
        });
      }
    };

    const startContinuationPage = (repeatTableHeader: boolean): number => {
      drawPageFooter(false);
      doc.addPage();
      const nextY = drawContinuationHeader();
      return repeatTableHeader ? drawTableHeader(nextY) : nextY;
    };

    let cursorY = drawFirstPageHeader();
    cursorY = drawMetadataCard(cursorY);
    cursorY = drawTableHeader(cursorY);

    // Items rows
    const rowPadY = 9;
    const detailsGap = 2.5;
    for (const item of data.items) {
      const qtyText = String(item.qty);
      const unitPriceText = formatMYR(item.unitPrice);
      const lineTotalText = formatMYR(item.unitPrice * item.qty);

      const activityH = measureText(item.activityName, bold, 9.5, COLUMNS.item.width);
      const detailsH = item.details ? detailsGap + measureText(item.details, regular, 8, COLUMNS.item.width) : 0;
      const variantH = measureText(item.variantLabel, regular, 9, COLUMNS.variant.width);
      const qtyH = measureText(qtyText, regular, 9, COLUMNS.qty.width);
      const priceH = measureText(unitPriceText, regular, 9, COLUMNS.price.width);
      const totalH = measureText(lineTotalText, bold, 9.5, COLUMNS.total.width);

      const rowContentH = Math.max(activityH + detailsH, variantH, qtyH, priceH, totalH);
      const rowTotalH = rowContentH + rowPadY * 2;

      if (cursorY + rowTotalH > CONTENT_BOTTOM) {
        cursorY = startContinuationPage(true);
      }

      const textY = cursorY + rowPadY;
      doc.font(bold).fontSize(9.5).fillColor(COLORS.ink).text(item.activityName, COLUMNS.item.x, textY, {
        width: COLUMNS.item.width,
      });
      if (item.details) {
        doc.font(regular).fontSize(8).fillColor(COLORS.muted).text(item.details, COLUMNS.item.x, textY + activityH + detailsGap, {
          width: COLUMNS.item.width,
        });
      }
      doc.font(regular).fontSize(9).fillColor(COLORS.body).text(item.variantLabel, COLUMNS.variant.x, textY, {
        width: COLUMNS.variant.width,
      });
      doc.font(regular).fontSize(9).fillColor(COLORS.body).text(qtyText, COLUMNS.qty.x, textY, {
        width: COLUMNS.qty.width,
        align: COLUMNS.qty.align,
      });
      doc.font(regular).fontSize(9).fillColor(COLORS.body).text(unitPriceText, COLUMNS.price.x, textY, {
        width: COLUMNS.price.width,
        align: COLUMNS.price.align,
      });
      doc.font(bold).fontSize(9.5).fillColor(COLORS.ink).text(lineTotalText, COLUMNS.total.x, textY, {
        width: COLUMNS.total.width,
        align: COLUMNS.total.align,
      });

      cursorY += rowTotalH;
      doc.moveTo(PAGE_LEFT, cursorY).lineTo(PAGE_RIGHT, cursorY).lineWidth(0.5).strokeColor(COLORS.border).stroke();
    }

    // Totals block
    const totalsX = 320;
    const totalsLabelWidth = 136;
    const totalsValueX = totalsX + totalsLabelWidth + 8;
    const totalsValueWidth = PAGE_RIGHT - totalsValueX; // 83pt
    const subtotalValue = formatMYR(data.subtotal);
    const discountLabel = data.voucherCode ? `${copy.discount} (${data.voucherCode})` : copy.discount;
    const discountValue = `-${formatMYR(data.discount)}`;
    const grandTotalValue = formatMYR(data.total);

    const subtotalH = Math.max(
      measureText(copy.subtotal, regular, 9.5, totalsLabelWidth),
      measureText(subtotalValue, regular, 9.5, totalsValueWidth),
    );
    const discountH = data.discount > 0
      ? Math.max(
          measureText(discountLabel, regular, 9.5, totalsLabelWidth),
          measureText(discountValue, regular, 9.5, totalsValueWidth),
        ) + 8
      : 0;
    const grandTotalH = Math.max(
      measureText(copy.total, bold, 11, totalsLabelWidth),
      measureText(grandTotalValue, bold, 12, totalsValueWidth),
    );

    const totalsBlockHeight = 16 + subtotalH + discountH + 12 + grandTotalH + 18;
    if (cursorY + totalsBlockHeight > CONTENT_BOTTOM) {
      cursorY = startContinuationPage(false);
    }

    cursorY += 14;
    doc.font(regular).fontSize(9.5).fillColor(COLORS.muted).text(copy.subtotal, totalsX, cursorY, { width: totalsLabelWidth });
    doc.font(regular).fontSize(9.5).fillColor(COLORS.ink).text(subtotalValue, totalsValueX, cursorY, {
      width: totalsValueWidth,
      align: 'right',
    });
    cursorY += subtotalH + 8;

    if (data.discount > 0) {
      const rowH = Math.max(
        measureText(discountLabel, regular, 9.5, totalsLabelWidth),
        measureText(discountValue, regular, 9.5, totalsValueWidth),
      );
      doc.font(regular).fontSize(9.5).fillColor(COLORS.muted).text(discountLabel, totalsX, cursorY, { width: totalsLabelWidth });
      doc.font(regular).fontSize(9.5).fillColor(COLORS.body).text(discountValue, totalsValueX, cursorY, {
        width: totalsValueWidth,
        align: 'right',
      });
      cursorY += rowH + 8;
    }

    doc.moveTo(totalsX, cursorY).lineTo(PAGE_RIGHT, cursorY).lineWidth(0.75).strokeColor(COLORS.ruleStrong).stroke();
    cursorY += 8;

    const totalBoxPadY = 8;
    const totalBoxH = grandTotalH + totalBoxPadY * 2;
    doc.save();
    doc.roundedRect(totalsX - 10, cursorY, PAGE_RIGHT - (totalsX - 10), totalBoxH, 5).fill(COLORS.tint);
    doc.restore();

    doc.font(bold).fontSize(11).fillColor(COLORS.ink).text(copy.total, totalsX, cursorY + totalBoxPadY + 0.5, {
      width: totalsLabelWidth,
    });
    doc.font(bold).fontSize(12).fillColor(COLORS.navy).text(grandTotalValue, totalsValueX, cursorY + totalBoxPadY, {
      width: totalsValueWidth,
      align: 'right',
    });

    drawPageFooter(true);
    doc.end();
  });
}
