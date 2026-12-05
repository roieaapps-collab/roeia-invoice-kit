// Roeia Invoice Kit — ZATCA Phase 2 (SANDBOX-GRADE).
//
// HONEST LIMITS: this module generates UBL 2.1 invoice XML, an invoice
// hash / PIH chain, and a MOCK signature. It does NOT produce a
// ZATCA-compliant signed invoice: there is no CSID, no real XAdES
// signature, and no production submission. Real Phase 2 onboarding
// requires a CSID from ZATCA and C14N canonicalization over the signed
// document; here the hash is taken over the XML exactly as emitted
// (documented simplification). The JS and PHP ports emit byte-identical
// XML for the same input — that parity is pinned by the shared vectors.

import { computeTotals, formatMoney, formatQty, invoiceDateParts, round2 } from './totals.js';
import { base64OfText, sha256Base64, sha256Hex, tlvEncode, zatcaPhase1Pairs } from './zatca.js';

/**
 * PIH (Previous Invoice Hash) for the first invoice in a chain:
 * base64 of the raw SHA-256 bytes of "0"
 * (hex 5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9).
 */
export const INITIAL_PIH = 'X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=';

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function generateUuid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += '-';
    else if (i === 14) out += '4';
    else if (i === 19) out += hex[(Math.floor(Math.random() * 4) + 8) & 0xf];
    else out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

function postalAddressLines(lines, level, address, defaultCountry) {
  const addr = address ?? {};
  const hasAny = addr.street || addr.city || addr.postalCode || addr.country || defaultCountry;
  if (!hasAny) return;
  lines.push('  '.repeat(level) + '<cac:PostalAddress>');
  if (addr.street) lines.push('  '.repeat(level + 1) + '<cbc:StreetName>' + escapeXml(addr.street) + '</cbc:StreetName>');
  if (addr.city) lines.push('  '.repeat(level + 1) + '<cbc:CityName>' + escapeXml(addr.city) + '</cbc:CityName>');
  if (addr.postalCode) lines.push('  '.repeat(level + 1) + '<cbc:PostalZone>' + escapeXml(addr.postalCode) + '</cbc:PostalZone>');
  const country = addr.country ?? defaultCountry;
  if (country) {
    lines.push('  '.repeat(level + 1) + '<cac:Country>');
    lines.push('  '.repeat(level + 2) + '<cbc:IdentificationCode>' + escapeXml(country) + '</cbc:IdentificationCode>');
    lines.push('  '.repeat(level + 1) + '</cac:Country>');
  }
  lines.push('  '.repeat(level) + '</cac:PostalAddress>');
}

function partyTaxSchemeLines(lines, level, vatNumber) {
  if (!vatNumber) return;
  lines.push('  '.repeat(level) + '<cac:PartyTaxScheme>');
  lines.push('  '.repeat(level + 1) + '<cbc:CompanyID>' + escapeXml(vatNumber) + '</cbc:CompanyID>');
  lines.push('  '.repeat(level + 1) + '<cac:TaxScheme>');
  lines.push('  '.repeat(level + 2) + '<cbc:ID>VAT</cbc:ID>');
  lines.push('  '.repeat(level + 1) + '</cac:TaxScheme>');
  lines.push('  '.repeat(level) + '</cac:PartyTaxScheme>');
}

function taxCategoryLines(lines, level, vatRate) {
  lines.push('  '.repeat(level) + '<cbc:ID>' + (Number(vatRate) === 0 ? 'Z' : 'S') + '</cbc:ID>');
  lines.push('  '.repeat(level) + '<cbc:Percent>' + formatMoney(vatRate) + '</cbc:Percent>');
  lines.push('  '.repeat(level) + '<cac:TaxScheme>');
  lines.push('  '.repeat(level + 1) + '<cbc:ID>VAT</cbc:ID>');
  lines.push('  '.repeat(level) + '</cac:TaxScheme>');
}

/**
 * Build a UBL 2.1 Invoice XML string (sandbox-grade Phase 2 shape).
 *
 * opts: { icv = 1, previousInvoiceHash = INITIAL_PIH, uuid (generated
 * when omitted), invoiceType = 'simplified' | 'standard' }.
 * Simplified uses ProfileID "reporting:1.0" and InvoiceTypeCode
 * name="0200000"; standard uses "clearance:1.0" and name="0100000".
 * Formatting is frozen for JS/PHP byte parity: XML declaration, 2-space
 * indent, amounts with 2 decimals, trailing newline.
 */
export function buildUblXml(invoice, opts = {}) {
  const inv = invoice ?? {};
  const options = opts ?? {};
  const totals = computeTotals(inv);
  const parts = invoiceDateParts(inv);
  const currency = inv.currency ?? 'SAR';
  const invoiceType = options.invoiceType === 'standard' ? 'standard' : 'simplified';
  const profileId = invoiceType === 'standard' ? 'clearance:1.0' : 'reporting:1.0';
  const typeCodeName = invoiceType === 'standard' ? '0100000' : '0200000';
  const uuid = options.uuid ? String(options.uuid) : generateUuid();
  const icv = options.icv === undefined || options.icv === null ? 1 : options.icv;
  const pih = options.previousInvoiceHash ? String(options.previousInvoiceHash) : INITIAL_PIH;

  const seller = inv.seller ?? {};
  const buyer = inv.buyer ?? {};
  const sellerVat = seller.vatNumber ?? seller.taxId ?? '';
  const buyerVat = buyer.vatNumber ?? buyer.taxId ?? '';

  // One TaxSubtotal per distinct VAT rate, in first-seen order.
  const groups = [];
  const groupByRate = new Map();
  for (const line of totals.lines) {
    const key = String(line.vatRate);
    if (!groupByRate.has(key)) {
      const group = { vatRate: line.vatRate, taxable: 0, vatAmount: 0 };
      groupByRate.set(key, group);
      groups.push(group);
    }
    const group = groupByRate.get(key);
    group.taxable = round2(group.taxable + line.taxable);
    group.vatAmount = round2(group.vatAmount + line.vatAmount);
  }

  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">');
  lines.push('  <cbc:ProfileID>' + profileId + '</cbc:ProfileID>');
  lines.push('  <cbc:ID>' + escapeXml(inv.number ?? '') + '</cbc:ID>');
  lines.push('  <cbc:UUID>' + escapeXml(uuid) + '</cbc:UUID>');
  lines.push('  <cbc:IssueDate>' + escapeXml(parts.date) + '</cbc:IssueDate>');
  lines.push('  <cbc:IssueTime>' + escapeXml(parts.time) + '</cbc:IssueTime>');
  lines.push('  <cbc:InvoiceTypeCode name="' + typeCodeName + '">388</cbc:InvoiceTypeCode>');
  lines.push('  <cbc:DocumentCurrencyCode>' + escapeXml(currency) + '</cbc:DocumentCurrencyCode>');
  lines.push('  <cbc:TaxCurrencyCode>' + escapeXml(currency) + '</cbc:TaxCurrencyCode>');

  lines.push('  <cac:AdditionalDocumentReference>');
  lines.push('    <cbc:ID>ICV</cbc:ID>');
  lines.push('    <cbc:UUID>' + escapeXml(icv) + '</cbc:UUID>');
  lines.push('  </cac:AdditionalDocumentReference>');

  lines.push('  <cac:AdditionalDocumentReference>');
  lines.push('    <cbc:ID>PIH</cbc:ID>');
  lines.push('    <cac:Attachment>');
  lines.push('      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">' + escapeXml(pih) + '</cbc:EmbeddedDocumentBinaryObject>');
  lines.push('    </cac:Attachment>');
  lines.push('  </cac:AdditionalDocumentReference>');

  lines.push('  <cac:AccountingSupplierParty>');
  lines.push('    <cac:Party>');
  postalAddressLines(lines, 3, seller.address, 'SA');
  partyTaxSchemeLines(lines, 3, sellerVat ? String(sellerVat) : '');
  if (seller.name) {
    lines.push('      <cac:PartyLegalEntity>');
    lines.push('        <cbc:RegistrationName>' + escapeXml(seller.name) + '</cbc:RegistrationName>');
    lines.push('      </cac:PartyLegalEntity>');
  }
  lines.push('    </cac:Party>');
  lines.push('  </cac:AccountingSupplierParty>');

  lines.push('  <cac:AccountingCustomerParty>');
  lines.push('    <cac:Party>');
  if (buyer.address) postalAddressLines(lines, 3, buyer.address, null);
  partyTaxSchemeLines(lines, 3, buyerVat ? String(buyerVat) : '');
  if (buyer.name) {
    lines.push('      <cac:PartyLegalEntity>');
    lines.push('        <cbc:RegistrationName>' + escapeXml(buyer.name) + '</cbc:RegistrationName>');
    lines.push('      </cac:PartyLegalEntity>');
  }
  lines.push('    </cac:Party>');
  lines.push('  </cac:AccountingCustomerParty>');

  lines.push('  <cac:TaxTotal>');
  lines.push('    <cbc:TaxAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.totalVat) + '</cbc:TaxAmount>');
  for (const group of groups) {
    lines.push('    <cac:TaxSubtotal>');
    lines.push('      <cbc:TaxableAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(group.taxable) + '</cbc:TaxableAmount>');
    lines.push('      <cbc:TaxAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(group.vatAmount) + '</cbc:TaxAmount>');
    lines.push('      <cac:TaxCategory>');
    taxCategoryLines(lines, 4, group.vatRate);
    lines.push('      </cac:TaxCategory>');
    lines.push('    </cac:TaxSubtotal>');
  }
  lines.push('  </cac:TaxTotal>');

  lines.push('  <cac:LegalMonetaryTotal>');
  lines.push('    <cbc:LineExtensionAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.subtotal) + '</cbc:LineExtensionAmount>');
  lines.push('    <cbc:TaxExclusiveAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.subtotal) + '</cbc:TaxExclusiveAmount>');
  lines.push('    <cbc:TaxInclusiveAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.grandTotal) + '</cbc:TaxInclusiveAmount>');
  lines.push('    <cbc:AllowanceTotalAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.totalDiscount) + '</cbc:AllowanceTotalAmount>');
  lines.push('    <cbc:PayableAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(totals.grandTotal) + '</cbc:PayableAmount>');
  lines.push('  </cac:LegalMonetaryTotal>');

  totals.lines.forEach((line, index) => {
    lines.push('  <cac:InvoiceLine>');
    lines.push('    <cbc:ID>' + (index + 1) + '</cbc:ID>');
    lines.push('    <cbc:InvoicedQuantity unitCode="PCE">' + formatQty(line.qty) + '</cbc:InvoicedQuantity>');
    lines.push('    <cbc:LineExtensionAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.taxable) + '</cbc:LineExtensionAmount>');
    lines.push('    <cac:TaxTotal>');
    lines.push('      <cbc:TaxAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.vatAmount) + '</cbc:TaxAmount>');
    lines.push('      <cbc:RoundingAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.lineTotal) + '</cbc:RoundingAmount>');
    lines.push('    </cac:TaxTotal>');
    if (line.discountPercent > 0) {
      lines.push('    <cac:AllowanceCharge>');
      lines.push('      <cbc:ChargeIndicator>false</cbc:ChargeIndicator>');
      lines.push('      <cbc:Amount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.discountAmount) + '</cbc:Amount>');
      lines.push('    </cac:AllowanceCharge>');
    }
    lines.push('    <cac:Item>');
    lines.push('      <cbc:Name>' + escapeXml(line.name) + '</cbc:Name>');
    lines.push('      <cac:ClassifiedTaxCategory>');
    taxCategoryLines(lines, 4, line.vatRate);
    lines.push('      </cac:ClassifiedTaxCategory>');
    lines.push('    </cac:Item>');
    lines.push('    <cac:Price>');
    lines.push('      <cbc:PriceAmount currencyID="' + escapeXml(currency) + '">' + formatMoney(line.unitPrice) + '</cbc:PriceAmount>');
    lines.push('    </cac:Price>');
    lines.push('  </cac:InvoiceLine>');
  });

  lines.push('</Invoice>');
  return lines.join('\n') + '\n';
}

/**
 * Invoice hash: SHA-256 hex of the XML exactly as emitted.
 * Sandbox simplification — real ZATCA hashing uses C14N canonicalization
 * over the signed document with UBLExtensions removed.
 */
export function hashInvoice(xml) {
  return sha256Hex(String(xml));
}

/** PIH value for the next invoice: base64 of the raw SHA-256 of this XML. */
export function pihOf(xml) {
  return sha256Base64(String(xml));
}

function replaceFirst(text, search, replacement) {
  const index = text.indexOf(search);
  if (index === -1) return text;
  return text.slice(0, index) + replacement + text.slice(index + search.length);
}

/**
 * MOCK signer (sandbox only). Returns { signedXml, signatureValue,
 * certificateHash, invoiceHash, publicKey, certSignature, mock: true }.
 *
 * signatureValue is base64(SHA-256(xml + 'ROEIA-MOCK')) — deterministic
 * and clearly not a real signature. signedXml gains a UBLExtensions
 * placeholder and a cac:Signature block. This is NOT a ZATCA-compliant
 * signature and carries no CSID; production signing needs real ZATCA
 * onboarding. opts.certificatePem, when given, only changes
 * certificateHash (SHA-256 hex of the PEM text).
 */
export function signInvoiceMock(xml, opts = {}) {
  const source = String(xml);
  const options = opts ?? {};
  const signatureValue = sha256Base64(source + 'ROEIA-MOCK');
  const certificateHash = sha256Hex(options.certificatePem ?? 'ROEIA-MOCK-CERTIFICATE');
  const invoiceHash = pihOf(source);
  const publicKey = base64OfText('ROEIA-MOCK-KEY');
  const certSignature = sha256Base64('ROEIA-MOCK-CERT-SIGNATURE');

  const extensions = [
    '  <ext:UBLExtensions>',
    '    <ext:UBLExtension>',
    '      <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>',
    '      <ext:ExtensionContent>',
    '        <!-- MOCK signature (sandbox only): not ZATCA-compliant, no CSID. -->',
    '        <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">',
    '          <ds:SignatureValue>' + signatureValue + '</ds:SignatureValue>',
    '          <ds:KeyInfo>',
    '            <ds:X509Data>',
    '              <ds:X509Certificate>ROEIA-MOCK-CERTIFICATE</ds:X509Certificate>',
    '            </ds:X509Data>',
    '          </ds:KeyInfo>',
    '        </ds:Signature>',
    '      </ext:ExtensionContent>',
    '    </ext:UBLExtension>',
    '  </ext:UBLExtensions>',
  ].join('\n');

  const signatureBlock = [
    '  <cac:Signature>',
    '    <cbc:ID>urn:oasis:names:specification:signature:1</cbc:ID>',
    '    <cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod>',
    '  </cac:Signature>',
  ].join('\n');

  let signedXml = replaceFirst(
    source,
    '<Invoice xmlns=',
    '<Invoice xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns=',
  );
  const rootEnd = signedXml.indexOf('>\n', signedXml.indexOf('<Invoice'));
  if (rootEnd !== -1) {
    signedXml = signedXml.slice(0, rootEnd + 2) + extensions + '\n' + signedXml.slice(rootEnd + 2);
  }
  signedXml = replaceFirst(signedXml, '\n</Invoice>', '\n' + signatureBlock + '\n</Invoice>');

  return { signedXml, signatureValue, certificateHash, invoiceHash, publicKey, certSignature, mock: true };
}

/**
 * ZATCA Phase 2 QR payload (sandbox-grade): Phase 1 tags 1-5 plus
 * tag 6 invoice hash (base64), tag 7 signature (base64), tag 8 public
 * key (base64, mock value from the mock signer) and tag 9 certificate
 * signature (base64, mock). `signed` is the result of signInvoiceMock.
 * Throws INVALID_VAT like buildZatcaQr when the seller VAT is invalid.
 */
export function buildZatcaQrPhase2(invoice, signed) {
  const signedObj = signed ?? {};
  const pairs = zatcaPhase1Pairs(invoice);
  const invoiceHash = signedObj.invoiceHash ?? pihOf(signedObj.signedXml ?? '');
  pairs.push([6, String(invoiceHash)]);
  pairs.push([7, String(signedObj.signatureValue ?? '')]);
  pairs.push([8, String(signedObj.publicKey ?? base64OfText('ROEIA-MOCK-KEY'))]);
  pairs.push([9, String(signedObj.certSignature ?? sha256Base64('ROEIA-MOCK-CERT-SIGNATURE'))]);
  return tlvEncode(pairs);
}
