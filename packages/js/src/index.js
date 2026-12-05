// Roeia Invoice Kit — unified Saudi ZATCA + Egyptian ETA e-invoicing toolkit.
//
// SANDBOX LIMITS (plainly): ZATCA Phase 2 here is sandbox-grade — UBL XML,
// hash/PIH chaining and a mock signer. There is no CSID and no production
// submission. ETA submission is a mock client. Production use needs real
// ZATCA onboarding (CSID) and ETA portal credentials with a signing token.
//
// Zero runtime dependencies; runs in Node 18+, browsers, Deno and Bun.
// The PHP port (packages/php) mirrors this API and is proven byte-identical
// for UBL output by the shared vectors in test/vectors.json.

export { computeTotals, createInvoice, formatMoney, formatQty, invoiceDateParts, invoiceItems, numberToArabicWords, round2, tafqeet } from './totals.js';
export { base64Decode, base64Encode, base64OfText, buildZatcaQr, parseZatcaQr, sha256Base64, sha256Bytes, sha256Hex, tlvEncode, utf8Decode, utf8Encode, validateSaudiVat, zatcaPhase1Pairs } from './zatca.js';
export { INITIAL_PIH, buildUblXml, buildZatcaQrPhase2, escapeXml, hashInvoice, pihOf, signInvoiceMock } from './ubl.js';
export { MockEtaClient, buildEtaDocument, canonicalJson, etaSubmitMock, validateEtaDocument } from './eta.js';
export { escapeHtml, renderInvoiceHtml } from './html.js';
