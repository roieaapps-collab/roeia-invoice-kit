# roeia-invoice-kit (JavaScript)

Unified Saudi ZATCA + Egyptian ETA e-invoicing toolkit for Node 18+,
browsers, Deno and Bun. Zero runtime dependencies.

## Sandbox limits — read this first

- **ZATCA Phase 2 is sandbox-grade.** `buildUblXml` generates UBL 2.1
  invoice XML, `hashInvoice` / `pihOf` implement hash + PIH chaining, and
  `signInvoiceMock` produces a **mock** signature. There is **no CSID**,
  no real XAdES signature and no production submission. The invoice hash
  is taken over the XML exactly as emitted; real ZATCA hashing requires
  C14N canonicalization over the signed document. Production use needs
  real ZATCA onboarding.
- **ETA submission is a mock client.** `etaSubmitMock` / `MockEtaClient`
  make no network call and return a deterministic mock response. Real
  ETA submission needs ETA portal credentials and a signing token.
- The HTML invoice shows the QR **payload** as a Base64 text box;
  drawing the QR symbol itself needs a QR library, which this kit
  deliberately does not bundle.

## Install

```bash
npm install roeia-invoice-kit
```

## Usage

```js
import {
  computeTotals,
  buildZatcaQr,
  buildUblXml,
  signInvoiceMock,
  buildZatcaQrPhase2,
  buildEtaDocument,
  renderInvoiceHtml,
} from 'roeia-invoice-kit';

const invoice = {
  number: 'INV-1001',
  date: '2026-12-05',
  time: '10:30:00',
  seller: {
    name: 'شركة رؤية للبرمجيات',
    vatNumber: '310122393500003',
    address: { street: 'طريق الملك فهد', city: 'الرياض', postalCode: '12212', country: 'SA' },
  },
  buyer: { name: 'عميل تجريبي', vatNumber: '300000000000003' },
  items: [
    { name: 'خدمة تطوير تطبيق', qty: 2, unitPrice: 1000, vatRate: 15 },
    { name: 'دعم فني شهري', qty: 1, unitPrice: 500, vatRate: 15, discountPercent: 10 },
  ],
  currency: 'SAR',
};

const totals = computeTotals(invoice); // { lines, subtotal, totalVat, totalDiscount, grandTotal }
const qr = buildZatcaQr(invoice); // Phase 1 TLV payload (Base64)
const xml = buildUblXml(invoice, { icv: 1 }); // UBL 2.1 XML (sandbox-grade)
const signed = signInvoiceMock(xml); // MOCK signature, mock: true
const qr2 = buildZatcaQrPhase2(invoice, signed); // tags 1-9
const eta = buildEtaDocument(invoice); // ETA JSON document
const html = renderInvoiceHtml(invoice); // printable standalone HTML
```

## API

| Function | Purpose |
| --- | --- |
| `computeTotals(invoice)` | Per-line amounts + totals (half-up 2-decimal math) |
| `createInvoice(input)` | Computed invoice incl. Arabic amount-in-words |
| `tafqeet(amount, currency)` | Amount in Arabic words (SAR, EGP) |
| `validateSaudiVat(v)` | Saudi VAT rule: 15 digits, starts/ends with 3 |
| `buildZatcaQr(invoice)` | Phase 1 QR payload; throws `INVALID_VAT` |
| `parseZatcaQr(b64)` | Parse Phase 1/2 payload; `null` when malformed |
| `buildUblXml(invoice, opts)` | UBL 2.1 XML (`icv`, `previousInvoiceHash`, `uuid`, `invoiceType`) |
| `hashInvoice(xml)` / `pihOf(xml)` | SHA-256 hex / base64 PIH for chaining |
| `signInvoiceMock(xml, opts?)` | **Mock** signer (sandbox only) |
| `buildZatcaQrPhase2(invoice, signed)` | Phase 2 QR payload (tags 1-9, mock values) |
| `buildEtaDocument(invoice)` | ETA invoice JSON document |
| `validateEtaDocument(doc)` | Local validation: `{ valid, errors }` |
| `etaSubmitMock(doc)` / `MockEtaClient` | **Mock** ETA submission (no network) |
| `renderInvoiceHtml(invoice, opts?)` | Print-ready standalone HTML invoice |

The PHP port in `../php` mirrors this API and produces **byte-identical
UBL XML** for the same input (proven by the shared test vectors).

## Develop

```bash
node build.mjs                 # build dist/index.cjs
node --test test/invoice.test.mjs
```

MIT © Roeia
