<?php

declare(strict_types=1);

/**
 * Plain-PHP suite for Roeia Invoice Kit.
 * Consumes the shared ../../../test/vectors.json — no Composer needed.
 * Usage: php packages/php/tests/run.php   (exit code non-zero on failure)
 *
 * The UBL parity gate: EXPECTED_UBL_SHA256 must equal the JS suite's
 * value for the same vectors.ubl case — both suites print
 * UBL_SHA256=<hex> and CI compares them.
 */

require __DIR__ . '/../src/InvoiceKit.php';

use Roeia\InvoiceKit\InvoiceKit;

const EXPECTED_UBL_SHA256 = 'e2b193a27bb87793d4a632212a7dad3a19851fffbb55c08977f081911c30fe6e';

$vectorsPath = __DIR__ . '/../../../test/vectors.json';
$vectors = json_decode((string) file_get_contents($vectorsPath), true, 512, JSON_THROW_ON_ERROR);
$invoices = $vectors['invoices'];

$passed = 0;
$failed = 0;
$failures = [];

function record(bool $ok, string $label, mixed $actual, mixed $expected): void
{
    global $passed, $failed, $failures;
    if ($ok) {
        $passed++;
    } else {
        $failed++;
        $failures[] = $label
            . "\n    expected: " . json_encode($expected, JSON_UNESCAPED_UNICODE)
            . "\n    actual:   " . json_encode($actual, JSON_UNESCAPED_UNICODE);
    }
}

function check(string $label, mixed $actual, mixed $expected): void
{
    // Arrays compare loosely by key/value; scalars strictly, except
    // int/float pairs which compare numerically (JSON numbers).
    $ok = is_array($expected) || is_array($actual)
        ? ($actual == $expected)
        : ((is_int($actual) || is_float($actual)) && (is_int($expected) || is_float($expected))
            ? (float) $actual === (float) $expected
            : $actual === $expected);
    record($ok, $label, $actual, $expected);
}

function checkContains(string $label, string $haystack, string $needle): void
{
    record(str_contains($haystack, $needle), $label, 'missing: ' . $needle, 'contains: ' . $needle);
}

function checkNotContains(string $label, string $haystack, string $needle): void
{
    record(!str_contains($haystack, $needle), $label, 'found forbidden: ' . $needle, 'absent: ' . $needle);
}

function checkThrows(string $label, callable $fn): void
{
    try {
        $fn();
        record(false, $label, 'no exception', 'InvalidArgumentException');
    } catch (InvalidArgumentException) {
        record(true, $label, 'InvalidArgumentException', 'InvalidArgumentException');
    }
}

function xmlBalanced(string $xml): bool
{
    $xml = (string) preg_replace('/<\?xml[^>]*\?>/', '', $xml);
    $xml = (string) preg_replace('/<!--.*?-->/s', '', $xml);
    $count = preg_match_all('/<\/?([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/', $xml, $matches, PREG_SET_ORDER);
    if ($count === false) {
        return false;
    }
    $stack = [];
    foreach ($matches as $match) {
        if (str_starts_with($match[0], '</')) {
            if (array_pop($stack) !== $match[1]) {
                return false;
            }
        } elseif ($match[3] !== '/') {
            $stack[] = $match[1];
        }
    }
    return $stack === [];
}

// ------------------------------------------------------------------- totals
check('totals case count', count($vectors['totals']), 3);
foreach ($vectors['totals'] as $case) {
    $name = $case['invoice'];
    $expected = $case['expected'];
    $totals = InvoiceKit::computeTotals($invoices[$name]);
    check("totals $name subtotal", $totals['subtotal'], $expected['subtotal']);
    check("totals $name totalVat", $totals['totalVat'], $expected['totalVat']);
    check("totals $name totalDiscount", $totals['totalDiscount'], $expected['totalDiscount']);
    check("totals $name grandTotal", $totals['grandTotal'], $expected['grandTotal']);
    foreach ($expected['lines'] as $i => $expectedLine) {
        foreach (['gross', 'discountAmount', 'taxable', 'vatAmount', 'lineTotal'] as $field) {
            check("totals $name line $i $field", $totals['lines'][$i][$field], $expectedLine[$field]);
        }
    }
}

// -------------------------------------------------------------- ZATCA Phase 1
foreach ($vectors['zatcaQr'] as $case) {
    check(
        'zatcaQr ' . $case['invoice'],
        InvoiceKit::buildZatcaQr($invoices[$case['invoice']]),
        $case['expectedBase64']
    );
}
foreach ($vectors['parseQr'] as $i => $case) {
    check("parseQr[$i]", InvoiceKit::parseZatcaQr($case['base64']), $case['expected']);
}
check('parseQr empty null', InvoiceKit::parseZatcaQr(''), null);
check('parseQr truncated null', InvoiceKit::parseZatcaQr('AAAA'), null);
check('parseQr null null', InvoiceKit::parseZatcaQr(null), null);

check('validateVat case count', count($vectors['validateVat']), 5);
foreach ($vectors['validateVat'] as $case) {
    check('validateVat ' . $case['input'], InvoiceKit::validateSaudiVat($case['input']), $case['expected']);
}
check('validateVat empty', InvoiceKit::validateSaudiVat(''), false);
check('validateVat null', InvoiceKit::validateSaudiVat(null), false);

$badVat = $invoices['inv1'];
$badVat['seller']['vatNumber'] = '123';
checkThrows('buildZatcaQr invalid VAT throws', static fn () => InvoiceKit::buildZatcaQr($badVat));

// ------------------------------------------------------------------- hashes
check('sha256 empty', InvoiceKit::sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
check('sha256 abc', InvoiceKit::sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
check('sha256 of 0', InvoiceKit::sha256Hex('0'), '5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9');
check('INITIAL_PIH is base64 sha256 of 0', InvoiceKit::sha256Base64('0'), InvoiceKit::INITIAL_PIH);

// ---------------------------------------------------------------------- UBL
$xml = InvoiceKit::buildUblXml($invoices[$vectors['ubl']['invoice']], $vectors['ubl']['opts']);
foreach ($vectors['ubl']['mustContain'] as $needle) {
    checkContains('UBL contains ' . substr($needle, 0, 40), $xml, $needle);
}
check('UBL starts with declaration', str_starts_with($xml, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"), true);
check('UBL well-formed (balanced tags)', xmlBalanced($xml), true);
$ublHash = InvoiceKit::hashInvoice($xml);
echo 'UBL_SHA256=' . $ublHash . "\n";
check('UBL byte-parity hash', $ublHash, EXPECTED_UBL_SHA256);

$again = InvoiceKit::buildUblXml($invoices['inv1'], $vectors['ubl']['opts']);
check('UBL hash determinism', InvoiceKit::hashInvoice($again), $ublHash);

$nextPih = InvoiceKit::pihOf($xml);
check('pihOf is base64 sha256', $nextPih, InvoiceKit::sha256Base64($xml));
$second = InvoiceKit::buildUblXml($invoices['inv2'], [
    'icv' => 2,
    'uuid' => $vectors['ubl']['opts']['uuid'],
    'previousInvoiceHash' => $nextPih,
]);
checkContains('PIH chaining embeds previous hash', $second, $nextPih);
checkContains('ICV incremented', $second, '<cbc:UUID>2</cbc:UUID>');
check('second UBL well-formed', xmlBalanced($second), true);

$standard = InvoiceKit::buildUblXml($invoices['inv1'], array_merge($vectors['ubl']['opts'], ['invoiceType' => 'standard']));
checkContains('standard profile', $standard, 'clearance:1.0');
checkContains('standard type code', $standard, 'name="0100000"');
$mixed = InvoiceKit::buildUblXml($invoices['inv2'], ['icv' => 1, 'uuid' => $vectors['ubl']['opts']['uuid']]);
checkContains('zero-rated category Z', $mixed, '<cbc:ID>Z</cbc:ID>');
checkContains('standard-rated category S', $mixed, '<cbc:ID>S</cbc:ID>');
check('mixed UBL well-formed', xmlBalanced($mixed), true);

// ------------------------------------------------------------- mock signing
$signed = InvoiceKit::signInvoiceMock($xml);
check('mock signer flag', $signed['mock'], true);
checkContains('signedXml has Signature block', $signed['signedXml'], '<cac:Signature>');
checkContains('signedXml has UBLExtensions', $signed['signedXml'], 'UBLExtensions');
checkContains('signedXml carries signatureValue', $signed['signedXml'], $signed['signatureValue']);
check('signed invoiceHash is pihOf', $signed['invoiceHash'], $nextPih);
check('signedXml well-formed', xmlBalanced($signed['signedXml']), true);
$resigned = InvoiceKit::signInvoiceMock($xml);
check('mock signer deterministic', $resigned['signedXml'], $signed['signedXml']);

$phase2 = InvoiceKit::buildZatcaQrPhase2($invoices['inv1'], $signed);
$parsed = InvoiceKit::parseZatcaQr($phase2);
check('phase2 sellerName', $parsed['sellerName'] ?? null, $invoices['inv1']['seller']['name']);
check('phase2 vatNumber', $parsed['vatNumber'] ?? null, '310122393500003');
check('phase2 invoiceTotal', $parsed['invoiceTotal'] ?? null, '2817.50');
check('phase2 vatTotal', $parsed['vatTotal'] ?? null, '367.50');
check('phase2 invoiceHash tag 6', $parsed['invoiceHash'] ?? null, $signed['invoiceHash']);
check('phase2 signature tag 7', $parsed['signature'] ?? null, $signed['signatureValue']);
check('phase2 publicKey tag 8', $parsed['publicKey'] ?? null, $signed['publicKey']);
check('phase2 certSignature tag 9', $parsed['certSignature'] ?? null, $signed['certSignature']);

// ---------------------------------------------------------------------- ETA
$etaDoc = InvoiceKit::buildEtaDocument($invoices[$vectors['eta']['invoice']]);
check('ETA document equals vectors', $etaDoc, $vectors['eta']['expected']);
check(
    'ETA document canonical-json equals vectors',
    InvoiceKit::canonicalJson($etaDoc),
    InvoiceKit::canonicalJson($vectors['eta']['expected'])
);

foreach ($vectors['etaValidate'] as $i => $case) {
    $doc = $case['doc'] === 'eta.expected' ? $vectors['eta']['expected'] : $case['doc'];
    $result = InvoiceKit::validateEtaDocument($doc);
    check("etaValidate[$i] valid", $result['valid'], $case['expectedValid']);
    if (!$case['expectedValid']) {
        check("etaValidate[$i] has errors", $result['errors'] !== [], true);
    }
}
$tampered = $vectors['eta']['expected'];
$tampered['totalAmount'] = 1;
check('etaValidate tampered total invalid', InvoiceKit::validateEtaDocument($tampered)['valid'], false);

$mockA = InvoiceKit::etaSubmitMock($etaDoc);
$mockB = InvoiceKit::etaSubmitMock($etaDoc);
check('MockEta deterministic submissionId', $mockA['submissionId'], $mockB['submissionId']);
check('MockEta submissionId format', preg_match('/^MOCK-[0-9a-f]{16}$/', $mockA['submissionId']) === 1, true);
check('MockEta internalId', $mockA['acceptedDocuments'][0]['internalId'], 'EG-5001');
check('MockEta no rejections', $mockA['rejectedDocuments'], []);
check('MockEta flag', $mockA['mock'], true);

// --------------------------------------------------------------------- HTML
$html = InvoiceKit::renderInvoiceHtml($invoices['inv1']);
foreach ($vectors['htmlMustContain'] as $needle) {
    checkContains('HTML contains ' . $needle, $html, $needle);
}
checkContains('HTML QR scan label', $html, 'امسح رمز QR');
checkContains('HTML embeds QR payload', $html, InvoiceKit::buildZatcaQr($invoices['inv1']));

$evil = $invoices['inv1'];
$evil['seller']['name'] = '<script>alert(1)</script>';
$evil['items'][0]['name'] = '"><img src=x onerror=alert(1)>';
$escaped = InvoiceKit::renderInvoiceHtml($evil);
checkNotContains('HTML escapes seller script', $escaped, '<script>alert(1)</script>');
checkContains('HTML seller escaped form', $escaped, '&lt;script&gt;alert(1)&lt;/script&gt;');
checkNotContains('HTML escapes item img', $escaped, '<img src=x');

$english = InvoiceKit::renderInvoiceHtml($invoices['inv1'], ['lang' => 'en']);
checkContains('HTML english dir', $english, 'dir="ltr"');
checkContains('HTML english title', $english, 'Tax Invoice');

// ------------------------------------------------------------- tafqeet/misc
check('tafqeet SAR 2817.5', InvoiceKit::tafqeet(2817.5, 'SAR'), 'فقط ألفان وثمانمئة وسبعة عشر ريالاً سعودياً وخمسون هللة لا غير');
check('tafqeet zero', InvoiceKit::tafqeet(0, 'SAR'), 'فقط صفر ريال سعودي لا غير');
checkThrows('tafqeet unknown currency throws', static fn () => InvoiceKit::tafqeet(5, 'XXX'));
$created = InvoiceKit::createInvoice($invoices['inv1']);
check('createInvoice grandTotal', $created['grandTotal'], 2817.5);
check('createInvoice amountInWords', $created['amountInWords'], InvoiceKit::tafqeet(2817.5, 'SAR'));
check('createInvoice timestamp', $created['timestamp'], '2026-12-05T10:30:00Z');

// ------------------------------------------------------------------- report
$total = $passed + $failed;
echo "Roeia Invoice Kit — PHP plain suite\n";
echo "Vectors: {$vectorsPath}\n";
if ($failures !== []) {
    echo "\nFAILURES:\n";
    foreach ($failures as $failure) {
        echo "  ✗ {$failure}\n";
    }
}
echo "\n{$passed} passed, {$failed} failed, {$total} total\n";

exit($failed === 0 ? 0 : 1);
