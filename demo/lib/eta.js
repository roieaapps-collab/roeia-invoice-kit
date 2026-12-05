// Roeia Invoice Kit — Egyptian ETA (e-invoicing) document builder.
//
// HONEST LIMITS: buildEtaDocument produces the ETA invoice JSON document
// shape and validateEtaDocument checks it locally. Submission here is a
// MOCK client only — no network call is made. Real ETA submission needs
// ETA portal credentials and a signing token (USB token / HSM) plus the
// document signature step, none of which this sandbox kit performs.

import { computeTotals, invoiceDateParts, round2 } from './totals.js';
import { sha256Hex } from './zatca.js';

function etaAddress(address, includeBranch) {
  const addr = address ?? {};
  const out = {};
  if (includeBranch) out.branchID = String(addr.branchID ?? '0');
  out.country = String(addr.country ?? 'EG');
  if (addr.governate) out.governate = String(addr.governate);
  if (addr.regionCity) out.regionCity = String(addr.regionCity);
  if (addr.street) out.street = String(addr.street);
  if (addr.buildingNumber) out.buildingNumber = String(addr.buildingNumber);
  return out;
}

/**
 * Build an ETA invoice JSON document (documentType "I", version "1.0")
 * from a kit invoice. Amounts follow the frozen money math; VAT is
 * reported as tax type T1 / subType V009. taxpayerActivityCode defaults
 * to "6201".
 */
export function buildEtaDocument(invoice) {
  const inv = invoice ?? {};
  const totals = computeTotals(inv);
  const parts = invoiceDateParts(inv);
  const seller = inv.seller ?? {};
  const buyer = inv.buyer ?? {};

  const invoiceLines = totals.lines.map((line, index) => {
    const itemCode = String(line.itemCode ?? 'EGS-' + String(index + 1).padStart(3, '0'));
    return {
      description: line.name,
      itemType: 'EGS',
      itemCode,
      unitType: String(line.unitType ?? 'EA'),
      quantity: line.qty,
      internalCode: String(line.internalCode ?? itemCode),
      salesTotal: line.gross,
      total: line.lineTotal,
      valueDifference: 0,
      totalTaxableFees: 0,
      netTotal: line.taxable,
      itemsDiscount: line.discountAmount,
      unitValue: { currencySold: 'EGP', amountEGP: line.unitPrice },
      discount: { rate: line.discountPercent, amount: line.discountAmount },
      taxableItems: [
        { taxType: 'T1', amount: line.vatAmount, subType: 'V009', rate: line.vatRate },
      ],
    };
  });

  const receiver = {
    type: String(buyer.type ?? 'B'),
    name: String(buyer.name ?? ''),
    address: etaAddress(buyer.address, false),
  };
  const buyerId = buyer.taxId ?? buyer.vatNumber;
  if (buyerId) receiver.id = String(buyerId);

  const doc = {
    issuer: {
      type: 'B',
      id: String(seller.taxId ?? seller.vatNumber ?? ''),
      name: String(seller.name ?? ''),
      address: etaAddress(seller.address, true),
    },
    receiver,
    documentType: 'I',
    documentTypeVersion: '1.0',
    dateTimeIssued: parts.timestamp,
    taxpayerActivityCode: String(inv.activityCode ?? '6201'),
    internalID: String(inv.number ?? ''),
    invoiceLines,
    totalDiscountAmount: totals.totalDiscount,
    totalSalesAmount: round2(totals.subtotal + totals.totalDiscount),
    netAmount: totals.subtotal,
    totalAmount: totals.grandTotal,
    extraDiscountAmount: 0,
    totalItemsDiscountAmount: totals.totalDiscount,
    taxTotals: [{ taxType: 'T1', amount: totals.totalVat }],
  };
  if (inv.purchaseOrderReference) doc.purchaseOrderReference = String(inv.purchaseOrderReference);
  return doc;
}

function closeTo(a, b) {
  return Math.abs(Number(a) - Number(b)) <= 0.01;
}

/**
 * Validate an ETA document locally: required fields, issuer tax id
 * (9 digits), and totals consistency recomputed from the lines.
 * Returns { valid, errors } with stable English error strings.
 */
export function validateEtaDocument(doc) {
  const errors = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { valid: false, errors: ['document must be an object'] };
  }

  const issuer = doc.issuer ?? {};
  if (!/^\d{9}$/.test(String(issuer.id ?? ''))) errors.push('issuer.id must be 9 digits');
  if (!issuer.name) errors.push('issuer.name is required');
  if (!issuer.type) errors.push('issuer.type is required');

  const receiver = doc.receiver ?? {};
  if (!receiver.name) errors.push('receiver.name is required');
  if (!receiver.type) errors.push('receiver.type is required');

  if (doc.documentType !== 'I') errors.push('documentType must be "I"');
  if (!doc.documentTypeVersion) errors.push('documentTypeVersion is required');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(String(doc.dateTimeIssued ?? ''))) {
    errors.push('dateTimeIssued must be ISO 8601 UTC');
  }
  if (!doc.internalID) errors.push('internalID is required');
  if (!doc.taxpayerActivityCode) errors.push('taxpayerActivityCode is required');

  const lines = Array.isArray(doc.invoiceLines) ? doc.invoiceLines : [];
  if (lines.length === 0) errors.push('invoiceLines must not be empty');

  let sumSales = 0;
  let sumNet = 0;
  let sumDiscount = 0;
  let sumTax = 0;
  let sumTotal = 0;

  lines.forEach((line, i) => {
    const label = 'invoiceLines[' + i + ']';
    if (!line.description) errors.push(label + '.description is required');
    const qty = Number(line.quantity);
    const unitPrice = Number(line.unitValue?.amountEGP);
    if (!Number.isFinite(qty) || qty <= 0) errors.push(label + '.quantity must be positive');
    if (!Number.isFinite(unitPrice)) errors.push(label + '.unitValue.amountEGP is required');

    const gross = round2(qty * unitPrice);
    if (!closeTo(line.salesTotal, gross)) errors.push(label + '.salesTotal does not match quantity * unitValue');
    const discountAmount = Number(line.itemsDiscount ?? 0);
    const net = round2(gross - discountAmount);
    if (!closeTo(line.netTotal, net)) errors.push(label + '.netTotal does not match salesTotal - itemsDiscount');

    let lineTax = 0;
    const taxableItems = Array.isArray(line.taxableItems) ? line.taxableItems : [];
    for (const item of taxableItems) {
      const expectedTax = round2((net * Number(item.rate ?? 0)) / 100);
      if (!closeTo(item.amount, expectedTax)) errors.push(label + '.taxableItems amount does not match netTotal * rate');
      lineTax = round2(lineTax + Number(item.amount ?? 0));
    }
    if (!closeTo(line.total, round2(net + lineTax))) errors.push(label + '.total does not match netTotal + tax');

    sumSales = round2(sumSales + Number(line.salesTotal ?? 0));
    sumNet = round2(sumNet + Number(line.netTotal ?? 0));
    sumDiscount = round2(sumDiscount + discountAmount);
    sumTax = round2(sumTax + lineTax);
    sumTotal = round2(sumTotal + Number(line.total ?? 0));
  });

  if (lines.length > 0) {
    if (!closeTo(doc.totalSalesAmount, sumSales)) errors.push('totalSalesAmount does not match sum of salesTotal');
    if (!closeTo(doc.netAmount, sumNet)) errors.push('netAmount does not match sum of netTotal');
    if (!closeTo(doc.totalDiscountAmount, sumDiscount)) errors.push('totalDiscountAmount does not match sum of itemsDiscount');
    if (!closeTo(doc.totalAmount, sumTotal)) errors.push('totalAmount does not match sum of line totals');
    const taxTotal = Array.isArray(doc.taxTotals)
      ? doc.taxTotals.reduce((sum, t) => round2(sum + Number(t.amount ?? 0)), 0)
      : 0;
    if (!closeTo(taxTotal, sumTax)) errors.push('taxTotals does not match sum of taxableItems');
  }

  return { valid: errors.length === 0, errors };
}

// ------------------------------------------------------------ mock submission

function canonicalNumber(n) {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  return String(parseFloat(n.toFixed(6)));
}

/**
 * Deterministic JSON serialization (sorted keys, stable numbers) used
 * only for mock-submission hashing, so JS and PHP derive the same
 * submission id for the same document.
 */
export function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? canonicalNumber(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

function mockUuid(hash) {
  const variant = ['8', '9', 'a', 'b'][parseInt(hash[16], 16) % 4];
  return (
    hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) +
    '-' + variant + hash.slice(17, 20) + '-' + hash.slice(20, 32)
  );
}

/**
 * MOCK ETA submission (no network). Deterministic: the same document
 * always yields the same submissionId ('MOCK-' + first 16 hex chars of
 * SHA-256 of the canonical JSON), a hash-derived document uuid and longId.
 * Real submission requires ETA portal credentials and a signing token.
 */
export function etaSubmitMock(doc) {
  const hash = sha256Hex(canonicalJson(doc ?? {}));
  return {
    submissionId: 'MOCK-' + hash.slice(0, 16),
    acceptedDocuments: [
      {
        uuid: mockUuid(hash),
        longId: hash.slice(0, 32).toUpperCase(),
        internalId: String(doc?.internalID ?? ''),
      },
    ],
    rejectedDocuments: [],
    mock: true,
  };
}

/** Mock ETA client with the same deterministic behaviour as etaSubmitMock. */
export class MockEtaClient {
  submit(doc) {
    return etaSubmitMock(doc);
  }
}
