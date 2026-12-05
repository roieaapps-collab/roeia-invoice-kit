// Roeia Invoice Kit — Node.js example
// Run: node examples/node-example.mjs
// NOTE: ZATCA Phase 2 signing and ETA submission are SANDBOX/MOCK here —
// production needs a ZATCA CSID and ETA portal credentials + signing token.
import {
  computeTotals, buildZatcaQr, parseZatcaQr, buildUblXml,
  hashInvoice, pihOf, signInvoiceMock, buildZatcaQrPhase2,
  buildEtaDocument, validateEtaDocument, etaSubmitMock, renderInvoiceHtml,
} from '../packages/js/src/index.js';

// ---------- Saudi invoice (ZATCA) ----------
const saudiInvoice = {
  number: 'INV-1001',
  date: '2026-12-05', time: '10:30:00',
  currency: 'SAR',
  seller: {
    name: 'شركة رؤية للبرمجيات', vatNumber: '310122393500003',
    address: { street: 'طريق الملك فهد', city: 'الرياض', postalCode: '12212', country: 'SA' },
  },
  buyer: { name: 'عميل تجريبي', vatNumber: '300000000000003' },
  items: [
    { name: 'خدمة تطوير تطبيق', qty: 2, unitPrice: 1000, vatRate: 15 },
    { name: 'دعم فني شهري', qty: 1, unitPrice: 500, vatRate: 15, discountPercent: 10 },
  ],
};

const totals = computeTotals(saudiInvoice);
console.log('Totals:', totals.subtotal, totals.totalVat, totals.grandTotal);
// Totals: 2450 367.5 2817.5

const qr = buildZatcaQr(saudiInvoice); // Phase 1 TLV payload (base64)
console.log('ZATCA QR payload:', qr);
console.log('Parsed back:', parseZatcaQr(qr));

const xml = buildUblXml(saudiInvoice, { icv: 1 }); // Phase 2 sandbox UBL 2.1
console.log('Invoice hash:', await hashInvoice(xml));
console.log('PIH for next invoice:', await pihOf(xml));

const signed = await signInvoiceMock(xml); // MOCK signer — not a CSID
console.log('Mock signature:', signed.signatureValue);
console.log('Phase 2 QR payload:', await buildZatcaQrPhase2(saudiInvoice, signed));

// ---------- Egyptian invoice (ETA) ----------
const egyptInvoice = {
  number: 'EG-5001',
  date: '2026-12-05', time: '12:00:00',
  currency: 'EGP', activityCode: '6201',
  seller: {
    name: 'شركة رؤية مصر', taxId: '123456789',
    address: { buildingNumber: '10', country: 'EG', governate: 'Cairo', regionCity: 'Nasr City', street: 'Abbas El Akkad' },
  },
  buyer: { name: 'عميل مصري', taxId: '29901011234567', type: 'P' },
  items: [
    { name: 'اشتراك شهري', qty: 1, unitPrice: 1000, vatRate: 14, itemCode: 'EGS-001' },
    { name: 'رسوم إعداد', qty: 2, unitPrice: 250, vatRate: 14, discountPercent: 20, itemCode: 'EGS-002' },
  ],
};

const etaDoc = buildEtaDocument(egyptInvoice);
console.log('ETA total:', etaDoc.totalAmount); // 1596
console.log('ETA validation:', validateEtaDocument(etaDoc));
console.log('ETA mock submission:', await etaSubmitMock(etaDoc)); // MOCK — no network

// ---------- Printable Arabic invoice ----------
const html = renderInvoiceHtml(saudiInvoice, { qrBase64: qr });
console.log('Printable invoice HTML length:', html.length);
