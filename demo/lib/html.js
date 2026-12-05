// Roeia Invoice Kit — printable standalone HTML invoice.
//
// renderInvoiceHtml returns one self-contained HTML string (inline CSS,
// no external assets) suitable for saving or printing. All user text is
// HTML-escaped. The QR payload is shown honestly as a Base64 text box:
// drawing an actual QR symbol needs a QR library, which this
// zero-dependency kit deliberately does not bundle — pass the payload
// (or let it be computed) to any QR renderer to draw the symbol.

import { computeTotals, formatMoney, formatQty, invoiceDateParts, tafqeet } from './totals.js';
import { buildZatcaQr } from './zatca.js';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const LABELS = {
  ar: {
    title: 'فاتورة ضريبية',
    invoiceNo: 'رقم الفاتورة',
    date: 'التاريخ',
    seller: 'البائع',
    buyer: 'المشتري',
    taxId: 'الرقم الضريبي',
    item: 'الصنف',
    qty: 'الكمية',
    unitPrice: 'سعر الوحدة',
    discount: 'الخصم',
    taxable: 'الخاضع للضريبة',
    vat: 'ضريبة القيمة المضافة',
    lineTotal: 'الإجمالي',
    subtotal: 'الإجمالي قبل الضريبة',
    totalDiscount: 'إجمالي الخصم',
    totalVat: 'إجمالي الضريبة',
    grandTotal: 'الإجمالي المستحق',
    inWords: 'المبلغ كتابة',
    scanQr: 'امسح رمز QR',
    qrNote: 'حمولة رمز QR (نص Base64) — اربط أي مكتبة QR لرسم الرمز نفسه.',
  },
  en: {
    title: 'Tax Invoice',
    invoiceNo: 'Invoice No.',
    date: 'Date',
    seller: 'Seller',
    buyer: 'Buyer',
    taxId: 'Tax ID',
    item: 'Item',
    qty: 'Qty',
    unitPrice: 'Unit Price',
    discount: 'Discount',
    taxable: 'Taxable',
    vat: 'VAT',
    lineTotal: 'Total',
    subtotal: 'Subtotal',
    totalDiscount: 'Total Discount',
    totalVat: 'Total VAT',
    grandTotal: 'Grand Total',
    inWords: 'Amount in words',
    scanQr: 'Scan the QR code',
    qrNote: 'QR payload (Base64 text) — plug in any QR library to draw the symbol itself.',
  },
};

function addressText(address, lang) {
  const addr = address ?? {};
  const parts = [addr.street, addr.city, addr.regionCity, addr.governate, addr.buildingNumber, addr.postalCode, addr.country]
    .filter((p) => p !== undefined && p !== null && String(p) !== '')
    .map((p) => String(p));
  return parts.join(lang === 'ar' ? '، ' : ', ');
}

function partyBlock(title, party, lang, labels) {
  const taxId = party?.vatNumber ?? party?.taxId ?? '';
  const address = addressText(party?.address, lang);
  const rows = ['<section class="party">', '<h2>' + escapeHtml(title) + '</h2>'];
  rows.push('<p class="party-name">' + escapeHtml(party?.name ?? '') + '</p>');
  if (taxId) rows.push('<p>' + escapeHtml(labels.taxId) + ': <span dir="ltr">' + escapeHtml(taxId) + '</span></p>');
  if (address) rows.push('<p>' + escapeHtml(address) + '</p>');
  rows.push('</section>');
  return rows.join('\n');
}

/**
 * Render a print-ready standalone HTML invoice.
 * opts: { qrBase64 (computed as a ZATCA Phase 1 payload when omitted and
 * the seller VAT is valid), lang = 'ar' | 'en', dir (defaults to rtl for
 * ar, ltr for en) }.
 */
export function renderInvoiceHtml(invoice, opts = {}) {
  const inv = invoice ?? {};
  const options = opts ?? {};
  const lang = options.lang === 'en' ? 'en' : 'ar';
  const dir = options.dir ?? (lang === 'ar' ? 'rtl' : 'ltr');
  const labels = LABELS[lang];
  const totals = computeTotals(inv);
  const parts = invoiceDateParts(inv);
  const currency = inv.currency ?? 'SAR';

  let qrBase64 = options.qrBase64 ? String(options.qrBase64) : '';
  if (!qrBase64) {
    try {
      qrBase64 = buildZatcaQr(inv);
    } catch {
      qrBase64 = '';
    }
  }

  let amountInWords = '';
  if (lang === 'ar') {
    try {
      amountInWords = tafqeet(totals.grandTotal, currency);
    } catch {
      amountInWords = '';
    }
  }

  const rows = totals.lines
    .map((line, index) => [
      '<tr>',
      '<td>' + (index + 1) + '</td>',
      '<td>' + escapeHtml(line.name) + '</td>',
      '<td>' + formatQty(line.qty) + '</td>',
      '<td>' + formatMoney(line.unitPrice) + '</td>',
      '<td>' + formatMoney(line.discountAmount) + '</td>',
      '<td>' + formatMoney(line.taxable) + '</td>',
      '<td>' + formatMoney(line.vatAmount) + '</td>',
      '<td>' + formatMoney(line.lineTotal) + '</td>',
      '</tr>',
    ].join(''))
    .join('\n');

  const qrBlock = qrBase64
    ? [
        '<div class="qr">',
        '<p class="qr-title">' + escapeHtml(labels.scanQr) + '</p>',
        '<code dir="ltr">' + escapeHtml(qrBase64) + '</code>',
        '<p class="qr-note">' + escapeHtml(labels.qrNote) + '</p>',
        '</div>',
      ].join('\n')
    : '';

  const wordsBlock = amountInWords
    ? '<p class="words">' + escapeHtml(labels.inWords) + ': ' + escapeHtml(amountInWords) + '</p>'
    : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="' + lang + '" dir="' + escapeHtml(dir) + '">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>' + escapeHtml(labels.title) + ' ' + escapeHtml(inv.number ?? '') + '</title>',
    '<style>',
    'body{font-family:system-ui,"Segoe UI",Tahoma,Arial,sans-serif;margin:24px;color:#14202e;background:#fff}',
    '.invoice{max-width:820px;margin:0 auto;border:1px solid #d7dee8;border-radius:12px;padding:28px}',
    'h1{font-size:22px;margin:0 0 4px}',
    'h2{font-size:15px;margin:0 0 6px;color:#0b3b66}',
    '.meta{color:#4a5a6d;font-size:14px;margin:2px 0}',
    '.parties{display:flex;gap:24px;flex-wrap:wrap;margin:20px 0}',
    '.party{flex:1 1 260px;border:1px solid #e4eaf1;border-radius:8px;padding:14px}',
    '.party-name{font-weight:700;font-size:16px;margin:0 0 6px}',
    '.party p{margin:3px 0;font-size:14px}',
    'table{width:100%;border-collapse:collapse;margin:16px 0;font-size:14px}',
    'th,td{border:1px solid #d7dee8;padding:8px;text-align:start}',
    'th{background:#eef3f8}',
    '.totals{margin-inline-start:auto;width:min(360px,100%)}',
    '.totals td:last-child{text-align:end;font-variant-numeric:tabular-nums}',
    '.grand td{font-weight:800;background:#eef3f8}',
    '.words{font-size:14px;background:#f7fafc;border:1px dashed #b9c7d6;border-radius:8px;padding:10px}',
    '.qr{margin-top:20px;border:2px solid #14202e;border-radius:8px;padding:14px;text-align:center}',
    '.qr-title{font-weight:700;margin:0 0 8px}',
    '.qr code{display:block;word-break:break-all;font-size:12px;background:#f2f5f8;padding:10px;border-radius:6px}',
    '.qr-note{font-size:12px;color:#4a5a6d;margin:8px 0 0}',
    '@media print{body{margin:0}.invoice{border:none}}',
    '</style>',
    '</head>',
    '<body>',
    '<main class="invoice">',
    '<h1>' + escapeHtml(labels.title) + '</h1>',
    '<p class="meta">' + escapeHtml(labels.invoiceNo) + ': <span dir="ltr">' + escapeHtml(inv.number ?? '') + '</span></p>',
    '<p class="meta">' + escapeHtml(labels.date) + ': <span dir="ltr">' + escapeHtml(parts.date + ' ' + parts.time) + '</span></p>',
    '<div class="parties">',
    partyBlock(labels.seller, inv.seller ?? {}, lang, labels),
    partyBlock(labels.buyer, inv.buyer ?? {}, lang, labels),
    '</div>',
    '<table>',
    '<thead><tr><th>#</th><th>' + escapeHtml(labels.item) + '</th><th>' + escapeHtml(labels.qty) + '</th><th>' + escapeHtml(labels.unitPrice) + '</th><th>' + escapeHtml(labels.discount) + '</th><th>' + escapeHtml(labels.taxable) + '</th><th>' + escapeHtml(labels.vat) + '</th><th>' + escapeHtml(labels.lineTotal) + '</th></tr></thead>',
    '<tbody>',
    rows,
    '</tbody>',
    '</table>',
    '<table class="totals">',
    '<tr><td>' + escapeHtml(labels.subtotal) + '</td><td>' + formatMoney(totals.subtotal) + ' ' + escapeHtml(currency) + '</td></tr>',
    '<tr><td>' + escapeHtml(labels.totalDiscount) + '</td><td>' + formatMoney(totals.totalDiscount) + ' ' + escapeHtml(currency) + '</td></tr>',
    '<tr><td>' + escapeHtml(labels.totalVat) + '</td><td>' + formatMoney(totals.totalVat) + ' ' + escapeHtml(currency) + '</td></tr>',
    '<tr class="grand"><td>' + escapeHtml(labels.grandTotal) + '</td><td>' + formatMoney(totals.grandTotal) + ' ' + escapeHtml(currency) + '</td></tr>',
    '</table>',
    wordsBlock,
    qrBlock,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}
