# roeia/invoice-kit (PHP)

Unified Saudi ZATCA + Egyptian ETA e-invoicing toolkit for PHP 8.1+.
Zero runtime dependencies beyond PHP itself (ext-mbstring).

## Sandbox limits — read this first

- **ZATCA Phase 2 is sandbox-grade.** `buildUblXml` generates UBL 2.1
  invoice XML, `hashInvoice` / `pihOf` implement hash + PIH chaining, and
  `signInvoiceMock` produces a **mock** signature. There is **no CSID**,
  no real XAdES signature and no production submission. The invoice hash
  is taken over the XML exactly as emitted; real ZATCA hashing requires
  C14N canonicalization over the signed document. Production use needs
  real ZATCA onboarding.
- **ETA submission is a mock client.** `etaSubmitMock` makes no network
  call and returns a deterministic mock response. Real ETA submission
  needs ETA portal credentials and a signing token.
- The HTML invoice shows the QR **payload** as a Base64 text box;
  drawing the QR symbol itself needs a QR library, which this kit
  deliberately does not bundle.

## Install

```bash
composer require roeia/invoice-kit
```

## Usage

```php
<?php

use Roeia\InvoiceKit\InvoiceKit;

$invoice = [
    'number' => 'INV-1001',
    'date' => '2026-12-05',
    'time' => '10:30:00',
    'seller' => [
        'name' => 'شركة رؤية للبرمجيات',
        'vatNumber' => '310122393500003',
        'address' => ['street' => 'طريق الملك فهد', 'city' => 'الرياض', 'postalCode' => '12212', 'country' => 'SA'],
    ],
    'buyer' => ['name' => 'عميل تجريبي', 'vatNumber' => '300000000000003'],
    'items' => [
        ['name' => 'خدمة تطوير تطبيق', 'qty' => 2, 'unitPrice' => 1000, 'vatRate' => 15],
        ['name' => 'دعم فني شهري', 'qty' => 1, 'unitPrice' => 500, 'vatRate' => 15, 'discountPercent' => 10],
    ],
    'currency' => 'SAR',
];

$totals = InvoiceKit::computeTotals($invoice); // lines, subtotal, totalVat, totalDiscount, grandTotal
$qr = InvoiceKit::buildZatcaQr($invoice);      // Phase 1 TLV payload (Base64)
$xml = InvoiceKit::buildUblXml($invoice, ['icv' => 1]); // UBL 2.1 XML (sandbox-grade)
$signed = InvoiceKit::signInvoiceMock($xml);   // MOCK signature, 'mock' => true
$qr2 = InvoiceKit::buildZatcaQrPhase2($invoice, $signed); // tags 1-9
$eta = InvoiceKit::buildEtaDocument($invoice); // ETA JSON document
$html = InvoiceKit::renderInvoiceHtml($invoice); // printable standalone HTML
```

## API

All methods are static on `Roeia\InvoiceKit\InvoiceKit` and mirror the
JavaScript package name-for-name: `computeTotals`, `createInvoice`,
`tafqeet`, `validateSaudiVat`, `buildZatcaQr`, `parseZatcaQr`,
`buildUblXml`, `hashInvoice`, `pihOf`, `signInvoiceMock`,
`buildZatcaQrPhase2`, `buildEtaDocument`, `validateEtaDocument`,
`etaSubmitMock`, `renderInvoiceHtml`. Invalid VAT input throws
`InvalidArgumentException`.

The UBL XML output is **byte-identical** to the JavaScript port for the
same input (proven by the shared test vectors).

## Develop

```bash
php tests/run.php   # plain suite over ../../../test/vectors.json
```

MIT © Roeia
