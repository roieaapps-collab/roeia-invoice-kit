<?php
// Roeia Invoice Kit — PHP example
// Run: php examples/php-example.php
// NOTE: ZATCA Phase 2 signing and ETA submission are SANDBOX/MOCK here —
// production needs a ZATCA CSID and ETA portal credentials + signing token.

// Autoload: Composer install (vendor/autoload.php) or direct src includes.
$autoload = __DIR__ . '/../packages/php/vendor/autoload.php';
if (file_exists($autoload)) {
    require $autoload;
} else {
    foreach (glob(__DIR__ . '/../packages/php/src/*.php') ?: [] as $file) {
        require_once $file;
    }
}

use Roeia\InvoiceKit\InvoiceKit;

// ---------- Saudi invoice (ZATCA) ----------
$saudiInvoice = [
    'number' => 'INV-1001',
    'date' => '2026-12-05', 'time' => '10:30:00',
    'currency' => 'SAR',
    'seller' => [
        'name' => 'شركة رؤية للبرمجيات', 'vatNumber' => '310122393500003',
        'address' => ['street' => 'طريق الملك فهد', 'city' => 'الرياض', 'postalCode' => '12212', 'country' => 'SA'],
    ],
    'buyer' => ['name' => 'عميل تجريبي', 'vatNumber' => '300000000000003'],
    'items' => [
        ['name' => 'خدمة تطوير تطبيق', 'qty' => 2, 'unitPrice' => 1000, 'vatRate' => 15],
        ['name' => 'دعم فني شهري', 'qty' => 1, 'unitPrice' => 500, 'vatRate' => 15, 'discountPercent' => 10],
    ],
];

$totals = InvoiceKit::computeTotals($saudiInvoice);
echo "Totals: {$totals['subtotal']} {$totals['totalVat']} {$totals['grandTotal']}\n";
// Totals: 2450 367.5 2817.5

$qr = InvoiceKit::buildZatcaQr($saudiInvoice); // Phase 1 TLV payload (base64)
echo "ZATCA QR payload: {$qr}\n";
print_r(InvoiceKit::parseZatcaQr($qr));

$xml = InvoiceKit::buildUblXml($saudiInvoice, ['icv' => 1]); // Phase 2 sandbox UBL 2.1
echo 'Invoice hash: ' . InvoiceKit::hashInvoice($xml) . "\n";
echo 'PIH for next invoice: ' . InvoiceKit::pihOf($xml) . "\n";

$signed = InvoiceKit::signInvoiceMock($xml); // MOCK signer — not a CSID
echo "Mock signature: {$signed['signatureValue']}\n";
echo 'Phase 2 QR payload: ' . InvoiceKit::buildZatcaQrPhase2($saudiInvoice, $signed) . "\n";

// ---------- Egyptian invoice (ETA) ----------
$egyptInvoice = [
    'number' => 'EG-5001',
    'date' => '2026-12-05', 'time' => '12:00:00',
    'currency' => 'EGP', 'activityCode' => '6201',
    'seller' => [
        'name' => 'شركة رؤية مصر', 'taxId' => '123456789',
        'address' => ['buildingNumber' => '10', 'country' => 'EG', 'governate' => 'Cairo', 'regionCity' => 'Nasr City', 'street' => 'Abbas El Akkad'],
    ],
    'buyer' => ['name' => 'عميل مصري', 'taxId' => '29901011234567', 'type' => 'P'],
    'items' => [
        ['name' => 'اشتراك شهري', 'qty' => 1, 'unitPrice' => 1000, 'vatRate' => 14, 'itemCode' => 'EGS-001'],
        ['name' => 'رسوم إعداد', 'qty' => 2, 'unitPrice' => 250, 'vatRate' => 14, 'discountPercent' => 20, 'itemCode' => 'EGS-002'],
    ],
];

$etaDoc = InvoiceKit::buildEtaDocument($egyptInvoice);
echo "ETA total: {$etaDoc['totalAmount']}\n"; // 1596
print_r(InvoiceKit::validateEtaDocument($etaDoc));
print_r(InvoiceKit::etaSubmitMock($etaDoc)); // MOCK — no network

// ---------- Printable Arabic invoice ----------
$html = InvoiceKit::renderInvoiceHtml($saudiInvoice, ['qrBase64' => $qr]);
echo 'Printable invoice HTML length: ' . strlen($html) . "\n";
