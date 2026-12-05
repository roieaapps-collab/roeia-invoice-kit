// Roeia Invoice Kit — TypeScript declarations.
//
// Sandbox limits: ZATCA Phase 2 is sandbox-grade (UBL XML + hash/PIH
// chaining + mock signer, no CSID, no production submission). ETA
// submission is a mock client. See the package README.

export interface InvoiceAddress {
  street?: string;
  city?: string;
  postalCode?: string;
  country?: string;
  /** ETA fields. */
  governate?: string;
  regionCity?: string;
  buildingNumber?: string;
  branchID?: string;
}

export interface InvoiceParty {
  name: string;
  /** Saudi VAT registration number (ZATCA). */
  vatNumber?: string;
  /** Egyptian tax id / national id (ETA). */
  taxId?: string;
  /** ETA receiver type: 'B' business or 'P' person. */
  type?: 'B' | 'P';
  address?: InvoiceAddress;
}

export interface InvoiceLineInput {
  name?: string;
  description?: string;
  qty?: number;
  quantity?: number;
  unitPrice?: number;
  price?: number;
  /** VAT percent; defaults to 15. May be 0 (exempt / zero-rated). */
  vatRate?: number;
  /** Discount percent of the line gross; defaults to 0. */
  discountPercent?: number;
  itemCode?: string;
  internalCode?: string;
  unitType?: string;
}

export interface ComputedLine extends InvoiceLineInput {
  name: string;
  qty: number;
  unitPrice: number;
  vatRate: number;
  discountPercent: number;
  gross: number;
  discountAmount: number;
  taxable: number;
  vatAmount: number;
  lineTotal: number;
}

export interface Invoice {
  number: string;
  /** YYYY-MM-DD or a full ISO datetime. */
  date: string;
  /** HH:mm:ss; defaults to 00:00:00. */
  time?: string;
  seller: InvoiceParty;
  buyer: InvoiceParty;
  items?: InvoiceLineInput[];
  lines?: InvoiceLineInput[];
  currency?: 'SAR' | 'EGP' | string;
  /** ETA taxpayer activity code; defaults to "6201". */
  activityCode?: string;
  purchaseOrderReference?: string;
}

export interface InvoiceTotals {
  lines: ComputedLine[];
  subtotal: number;
  totalVat: number;
  totalDiscount: number;
  grandTotal: number;
}

export interface ComputedInvoice extends Invoice {
  timestamp: string;
  lines: ComputedLine[];
  subtotal: number;
  totalVat: number;
  totalDiscount: number;
  grandTotal: number;
  amountInWords: string;
}

export interface ZatcaQrFields {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  invoiceTotal: string;
  vatTotal: string;
  /** Phase 2 tag 6 (base64 invoice hash), when present. */
  invoiceHash?: string;
  /** Phase 2 tag 7 (base64 signature), when present. */
  signature?: string;
  /** Phase 2 tag 8 (base64 public key), when present. */
  publicKey?: string;
  /** Phase 2 tag 9 (base64 certificate signature), when present. */
  certSignature?: string;
}

export interface UblOptions {
  icv?: number;
  previousInvoiceHash?: string;
  uuid?: string;
  invoiceType?: 'simplified' | 'standard';
}

export interface MockSignature {
  signedXml: string;
  signatureValue: string;
  certificateHash: string;
  invoiceHash: string;
  publicKey: string;
  certSignature: string;
  mock: true;
}

export interface EtaDocument {
  issuer: { type: string; id: string; name: string; address: Record<string, string> };
  receiver: { type: string; id?: string; name: string; address: Record<string, string> };
  documentType: string;
  documentTypeVersion: string;
  dateTimeIssued: string;
  taxpayerActivityCode: string;
  internalID: string;
  purchaseOrderReference?: string;
  invoiceLines: Array<Record<string, unknown>>;
  totalDiscountAmount: number;
  totalSalesAmount: number;
  netAmount: number;
  totalAmount: number;
  extraDiscountAmount: number;
  totalItemsDiscountAmount: number;
  taxTotals: Array<{ taxType: string; amount: number }>;
}

export interface EtaValidation {
  valid: boolean;
  errors: string[];
}

export interface EtaMockSubmission {
  submissionId: string;
  acceptedDocuments: Array<{ uuid: string; longId: string; internalId: string }>;
  rejectedDocuments: unknown[];
  mock: true;
}

export interface RenderHtmlOptions {
  qrBase64?: string;
  lang?: 'ar' | 'en';
  dir?: string;
}

/** Round half-up (away from zero) to 2 decimals, matching PHP round($x, 2). */
export function round2(value: number): number;
/** Format an amount with exactly 2 decimals, e.g. "2817.50". */
export function formatMoney(value: number): string;
/** Format a quantity without trailing zeros. */
export function formatQty(value: number): string;
export function invoiceDateParts(invoice: Invoice): { date: string; time: string; timestamp: string };
export function invoiceItems(invoice: Invoice): InvoiceLineInput[];
export function computeTotals(invoice: Invoice): InvoiceTotals;
export function createInvoice(input: Invoice): ComputedInvoice;
export function numberToArabicWords(value: number): string;
/** Spell a money amount in Arabic (SAR or EGP), cheque style. */
export function tafqeet(amount: number, currency?: 'SAR' | 'EGP'): string;

export function utf8Encode(str: string): number[];
export function utf8Decode(bytes: number[]): string;
export function base64Encode(bytes: number[]): string;
export function base64Decode(text: string): number[];
export function base64OfText(text: string): string;
export function sha256Bytes(inputBytes: number[]): number[];
export function sha256Hex(text: string): string;
export function sha256Base64(text: string): string;

/** Saudi VAT rule: 15 digits, starts and ends with 3. */
export function validateSaudiVat(value: string): boolean;
export function tlvEncode(pairs: Array<[number, string]>): string;
export function zatcaPhase1Pairs(invoice: Invoice): Array<[number, string]>;
/**
 * ZATCA Phase 1 QR payload (base64 TLV, tags 1-5).
 * Throws an Error with .code === 'INVALID_VAT' for an invalid seller VAT.
 */
export function buildZatcaQr(invoice: Invoice): string;
/** Parse a Phase 1 or Phase 2 QR payload; null when malformed. */
export function parseZatcaQr(base64: string): ZatcaQrFields | null;

/** PIH for the first invoice: base64 of the raw SHA-256 of "0". */
export const INITIAL_PIH: string;
export function escapeXml(value: unknown): string;
/** UBL 2.1 Invoice XML (sandbox-grade Phase 2 shape). */
export function buildUblXml(invoice: Invoice, opts?: UblOptions): string;
/** SHA-256 hex of the XML as emitted (sandbox simplification; real ZATCA uses C14N). */
export function hashInvoice(xml: string): string;
/** PIH for the next invoice: base64 of the raw SHA-256 of this XML. */
export function pihOf(xml: string): string;
/** MOCK signer — not ZATCA-compliant, no CSID. Sandbox only. */
export function signInvoiceMock(xml: string, opts?: { certificatePem?: string; privateKeyPem?: string }): MockSignature;
/** Phase 2 QR payload (tags 1-9) from a mock-signed invoice. */
export function buildZatcaQrPhase2(invoice: Invoice, signed: MockSignature): string;

export function buildEtaDocument(invoice: Invoice): EtaDocument;
export function validateEtaDocument(doc: unknown): EtaValidation;
export function canonicalJson(value: unknown): string;
/** MOCK ETA submission (no network); deterministic submissionId. */
export function etaSubmitMock(doc: EtaDocument): EtaMockSubmission;
export class MockEtaClient {
  submit(doc: EtaDocument): EtaMockSubmission;
}

export function escapeHtml(value: unknown): string;
/** Print-ready standalone HTML invoice (inline CSS, escaped text, QR payload box). */
export function renderInvoiceHtml(invoice: Invoice, opts?: RenderHtmlOptions): string;
