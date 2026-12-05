// Roeia Invoice Kit — JS suite over the shared vectors (test/vectors.json).
// Run: node build.mjs && node --test test/invoice.test.mjs
//
// The UBL parity gate: EXPECTED_UBL_SHA256 below must equal the PHP
// suite's value for the same vectors.ubl case — both suites print
// UBL_SHA256=<hex> and CI compares them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  INITIAL_PIH,
  MockEtaClient,
  buildEtaDocument,
  buildUblXml,
  buildZatcaQr,
  buildZatcaQrPhase2,
  computeTotals,
  createInvoice,
  etaSubmitMock,
  hashInvoice,
  parseZatcaQr,
  pihOf,
  renderInvoiceHtml,
  sha256Base64,
  sha256Hex,
  signInvoiceMock,
  tafqeet,
  validateEtaDocument,
  validateSaudiVat,
} from '../src/index.js';

const vectors = JSON.parse(
  readFileSync(new URL('../../../test/vectors.json', import.meta.url), 'utf8'),
);
const inv = (name) => vectors.invoices[name];

// Agreed JS/PHP byte-parity hash for vectors.ubl (see parity gate above).
const EXPECTED_UBL_SHA256 = 'e2b193a27bb87793d4a632212a7dad3a19851fffbb55c08977f081911c30fe6e';

function assertXmlBalanced(xml) {
  const withoutDeclaration = xml.replace(/<\?xml[^>]*\?>/, '');
  const withoutComments = withoutDeclaration.replace(/<!--[\s\S]*?-->/g, '');
  const tagPattern = /<\/?([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/g;
  const stack = [];
  let match;
  while ((match = tagPattern.exec(withoutComments)) !== null) {
    const [raw, name, , selfClosing] = match;
    if (raw.startsWith('</')) {
      assert.strictEqual(stack.pop(), name, 'mismatched closing tag ' + raw);
    } else if (selfClosing !== '/') {
      stack.push(name);
    }
  }
  assert.deepStrictEqual(stack, [], 'unclosed XML tags remain');
}

test('vectors: totals (3 cases exact)', () => {
  assert.strictEqual(vectors.totals.length, 3);
  for (const { invoice, expected } of vectors.totals) {
    const totals = computeTotals(inv(invoice));
    assert.strictEqual(totals.subtotal, expected.subtotal, invoice + ' subtotal');
    assert.strictEqual(totals.totalVat, expected.totalVat, invoice + ' totalVat');
    assert.strictEqual(totals.totalDiscount, expected.totalDiscount, invoice + ' totalDiscount');
    assert.strictEqual(totals.grandTotal, expected.grandTotal, invoice + ' grandTotal');
    assert.strictEqual(totals.lines.length, expected.lines.length, invoice + ' line count');
    expected.lines.forEach((expectedLine, i) => {
      for (const field of ['gross', 'discountAmount', 'taxable', 'vatAmount', 'lineTotal']) {
        assert.strictEqual(totals.lines[i][field], expectedLine[field], `${invoice} line ${i} ${field}`);
      }
    });
  }
});

test('vectors: zatcaQr base64 exact', () => {
  for (const { invoice, expectedBase64 } of vectors.zatcaQr) {
    assert.strictEqual(buildZatcaQr(inv(invoice)), expectedBase64, invoice);
  }
});

test('vectors: parseQr roundtrip + malformed null', () => {
  for (const { base64, expected } of vectors.parseQr) {
    assert.deepStrictEqual(parseZatcaQr(base64), expected);
  }
  // Roundtrip through buildZatcaQr for every QR vector.
  for (const { invoice } of vectors.zatcaQr) {
    const parsed = parseZatcaQr(buildZatcaQr(inv(invoice)));
    assert.strictEqual(parsed.sellerName, inv(invoice).seller.name);
    assert.strictEqual(parsed.vatNumber, inv(invoice).seller.vatNumber);
  }
  assert.strictEqual(parseZatcaQr(''), null);
  assert.strictEqual(parseZatcaQr('AAAA'), null); // valid base64, truncated TLV
  assert.strictEqual(parseZatcaQr(null), null);
});

test('vectors: validateVat (5 cases)', () => {
  assert.strictEqual(vectors.validateVat.length, 5);
  for (const { input, expected } of vectors.validateVat) {
    assert.strictEqual(validateSaudiVat(input), expected, input);
  }
  assert.strictEqual(validateSaudiVat(''), false);
  assert.strictEqual(validateSaudiVat(null), false);
});

test('buildZatcaQr throws INVALID_VAT for a bad seller VAT', () => {
  const bad = structuredClone(inv('inv1'));
  bad.seller.vatNumber = '123';
  assert.throws(
    () => buildZatcaQr(bad),
    (err) => err.code === 'INVALID_VAT',
  );
});

test('sha256 helpers match known digests', () => {
  assert.strictEqual(sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.strictEqual(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.strictEqual(sha256Hex('0'), '5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9');
  assert.strictEqual(sha256Base64('0'), INITIAL_PIH);
});

test('vectors: UBL mustContain + well-formed + parity hash', () => {
  const xml = buildUblXml(inv(vectors.ubl.invoice), vectors.ubl.opts);
  for (const needle of vectors.ubl.mustContain) {
    assert.ok(xml.includes(needle), 'UBL must contain: ' + needle);
  }
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
  assertXmlBalanced(xml);
  const hash = hashInvoice(xml);
  console.log('UBL_SHA256=' + hash);
  assert.strictEqual(hash, EXPECTED_UBL_SHA256, 'UBL byte-parity hash drifted');
});

test('UBL hash determinism + PIH chaining', () => {
  const first = buildUblXml(inv('inv1'), vectors.ubl.opts);
  const again = buildUblXml(inv('inv1'), vectors.ubl.opts);
  assert.strictEqual(hashInvoice(first), hashInvoice(again));

  const nextPih = pihOf(first);
  assert.strictEqual(nextPih, sha256Base64(first));
  const second = buildUblXml(inv('inv2'), { icv: 2, uuid: vectors.ubl.opts.uuid, previousInvoiceHash: nextPih });
  assert.ok(second.includes(nextPih), 'second invoice embeds PIH of the first');
  assert.ok(second.includes('<cbc:UUID>2</cbc:UUID>'), 'ICV incremented');
  assertXmlBalanced(second);
});

test('UBL standard type + zero-rated category', () => {
  const standard = buildUblXml(inv('inv1'), { ...vectors.ubl.opts, invoiceType: 'standard' });
  assert.ok(standard.includes('clearance:1.0'));
  assert.ok(standard.includes('name="0100000"'));
  const mixed = buildUblXml(inv('inv2'), { icv: 1, uuid: vectors.ubl.opts.uuid });
  assert.ok(mixed.includes('<cbc:ID>Z</cbc:ID>'), 'zero-rated line uses category Z');
  assert.ok(mixed.includes('<cbc:ID>S</cbc:ID>'), 'standard-rated line uses category S');
  assertXmlBalanced(mixed);
});

test('mock signer: mock flag, Signature block, determinism', () => {
  const xml = buildUblXml(inv('inv1'), vectors.ubl.opts);
  const signed = signInvoiceMock(xml);
  assert.strictEqual(signed.mock, true);
  assert.ok(signed.signedXml.includes('<cac:Signature>'));
  assert.ok(signed.signedXml.includes('UBLExtensions'));
  assert.ok(signed.signedXml.includes(signed.signatureValue));
  assert.strictEqual(signed.invoiceHash, pihOf(xml));
  assertXmlBalanced(signed.signedXml);
  const resigned = signInvoiceMock(xml);
  assert.strictEqual(resigned.signatureValue, signed.signatureValue);
  assert.strictEqual(resigned.signedXml, signed.signedXml);
});

test('phase2 QR parses tags 1-9', () => {
  const xml = buildUblXml(inv('inv1'), vectors.ubl.opts);
  const signed = signInvoiceMock(xml);
  const payload = buildZatcaQrPhase2(inv('inv1'), signed);
  const parsed = parseZatcaQr(payload);
  assert.strictEqual(parsed.sellerName, inv('inv1').seller.name);
  assert.strictEqual(parsed.vatNumber, '310122393500003');
  assert.strictEqual(parsed.invoiceTotal, '2817.50');
  assert.strictEqual(parsed.vatTotal, '367.50');
  assert.strictEqual(parsed.invoiceHash, signed.invoiceHash);
  assert.strictEqual(parsed.signature, signed.signatureValue);
  assert.strictEqual(parsed.publicKey, signed.publicKey);
  assert.strictEqual(parsed.certSignature, signed.certSignature);
});

test('vectors: ETA document deep-equal', () => {
  const doc = buildEtaDocument(inv(vectors.eta.invoice));
  assert.deepStrictEqual(doc, vectors.eta.expected);
});

test('vectors: etaValidate both cases', () => {
  for (const { doc, expectedValid } of vectors.etaValidate) {
    const resolved = doc === 'eta.expected' ? vectors.eta.expected : doc;
    const result = validateEtaDocument(resolved);
    assert.strictEqual(result.valid, expectedValid);
    if (!expectedValid) assert.ok(result.errors.length > 0);
  }
  const tampered = structuredClone(vectors.eta.expected);
  tampered.totalAmount = 1;
  assert.strictEqual(validateEtaDocument(tampered).valid, false);
});

test('MockEtaClient deterministic submissionId', () => {
  const doc = buildEtaDocument(inv('etaInv'));
  const a = etaSubmitMock(doc);
  const b = new MockEtaClient().submit(structuredClone(doc));
  assert.strictEqual(a.submissionId, b.submissionId);
  assert.match(a.submissionId, /^MOCK-[0-9a-f]{16}$/);
  assert.strictEqual(a.acceptedDocuments[0].internalId, 'EG-5001');
  assert.deepStrictEqual(a.rejectedDocuments, []);
  assert.strictEqual(a.mock, true);
});

test('vectors: html mustContain + escaping', () => {
  const html = renderInvoiceHtml(inv('inv1'));
  for (const needle of vectors.htmlMustContain) {
    assert.ok(html.includes(needle), 'HTML must contain: ' + needle);
  }
  assert.ok(html.includes('امسح رمز QR'));
  assert.ok(html.includes(buildZatcaQr(inv('inv1'))), 'QR payload embedded');

  const evil = structuredClone(inv('inv1'));
  evil.seller.name = '<script>alert(1)</script>';
  evil.items[0].name = '"><img src=x onerror=alert(1)>';
  const escaped = renderInvoiceHtml(evil);
  assert.ok(!escaped.includes('<script>alert(1)</script>'), 'seller name escaped');
  assert.ok(escaped.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!escaped.includes('<img src=x'), 'item name escaped');

  const english = renderInvoiceHtml(inv('inv1'), { lang: 'en' });
  assert.ok(english.includes('dir="ltr"'));
  assert.ok(english.includes('Tax Invoice'));
});

test('tafqeet + createInvoice amount in words', () => {
  assert.strictEqual(tafqeet(2817.5, 'SAR'), 'فقط ألفان وثمانمئة وسبعة عشر ريالاً سعودياً وخمسون هللة لا غير');
  assert.strictEqual(tafqeet(0, 'SAR'), 'فقط صفر ريال سعودي لا غير');
  const created = createInvoice(inv('inv1'));
  assert.strictEqual(created.grandTotal, 2817.5);
  assert.strictEqual(created.amountInWords, tafqeet(2817.5, 'SAR'));
  assert.strictEqual(created.timestamp, '2026-12-05T10:30:00Z');
});

test('CJS dist build exposes the same API', () => {
  const require = createRequire(import.meta.url);
  const cjs = require('../dist/index.cjs');
  assert.strictEqual(cjs.buildZatcaQr(inv('inv1')), vectors.zatcaQr[0].expectedBase64);
  assert.strictEqual(cjs.hashInvoice(cjs.buildUblXml(inv('inv1'), vectors.ubl.opts)), EXPECTED_UBL_SHA256);
  assert.strictEqual(typeof cjs.MockEtaClient, 'function');
});
