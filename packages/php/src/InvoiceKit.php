<?php

declare(strict_types=1);

namespace Roeia\InvoiceKit;

use InvalidArgumentException;

/**
 * Roeia Invoice Kit — PHP port.
 *
 * Static API mirroring the JavaScript package exactly (camelCase method
 * names, camelCase result keys). Semantics are frozen by the shared
 * contract and proven by test/vectors.json (see tests/run.php). The UBL
 * XML output is byte-identical to the JS port for the same input.
 *
 * SANDBOX LIMITS (plainly): ZATCA Phase 2 here is sandbox-grade — UBL
 * XML, hash/PIH chaining and a mock signer. There is no CSID and no
 * production submission. ETA submission is a mock client (no network).
 * Production use needs real ZATCA onboarding (CSID) and ETA portal
 * credentials with a signing token.
 */
class InvoiceKit
{
    /**
     * PIH (Previous Invoice Hash) for the first invoice in a chain:
     * base64 of the raw SHA-256 bytes of "0".
     */
    public const INITIAL_PIH = 'X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=';

    /** @var array<int, string> */
    private const TAG_NAMES = [
        1 => 'sellerName',
        2 => 'vatNumber',
        3 => 'timestamp',
        4 => 'invoiceTotal',
        5 => 'vatTotal',
        6 => 'invoiceHash',
        7 => 'signature',
        8 => 'publicKey',
        9 => 'certSignature',
    ];

    // ------------------------------------------------------------ money math

    /** Round half-up (away from zero) to 2 decimals. */
    public static function round2(int|float $value): float
    {
        return round((float) $value, 2);
    }

    /** Format an amount with exactly 2 decimals, e.g. "2817.50". */
    public static function formatMoney(int|float $value): string
    {
        return number_format(self::round2($value), 2, '.', '');
    }

    /** Format a quantity without trailing zeros, e.g. 2 -> "2", 2.5 -> "2.5". */
    public static function formatQty(int|float $value): string
    {
        $formatted = sprintf('%.6F', (float) $value);
        $formatted = rtrim(rtrim($formatted, '0'), '.');
        return $formatted === '' || $formatted === '-0' ? '0' : $formatted;
    }

    /**
     * Normalize an invoice's date/time into
     * ['date' => 'YYYY-MM-DD', 'time' => 'HH:mm:ss',
     *  'timestamp' => 'YYYY-MM-DDTHH:mm:ssZ'].
     *
     * @return array{date:string,time:string,timestamp:string}
     */
    public static function invoiceDateParts(array $invoice): array
    {
        $date = (string) ($invoice['date'] ?? '');
        $time = !empty($invoice['time']) ? (string) $invoice['time'] : '';
        $tIndex = strpos($date, 'T');
        if ($tIndex !== false) {
            if ($time === '') {
                $time = substr($date, $tIndex + 1);
            }
            $date = substr($date, 0, $tIndex);
        }
        $date = substr($date, 0, 10);
        if (str_ends_with($time, 'Z')) {
            $time = substr($time, 0, -1);
        }
        $time = substr($time, 0, 8);
        if (strlen($time) === 5) {
            $time .= ':00';
        }
        if ($time === '') {
            $time = '00:00:00';
        }
        return ['date' => $date, 'time' => $time, 'timestamp' => $date . 'T' . $time . 'Z'];
    }

    /** @return array<int, array<string, mixed>> */
    private static function invoiceItems(array $invoice): array
    {
        if (isset($invoice['items']) && is_array($invoice['items'])) {
            return $invoice['items'];
        }
        if (isset($invoice['lines']) && is_array($invoice['lines'])) {
            return $invoice['lines'];
        }
        return [];
    }

    /** @param array<string, mixed> $raw @return array<string, mixed> */
    private static function normalizeLine(array $raw): array
    {
        $line = $raw;
        $line['name'] = (string) ($raw['name'] ?? $raw['description'] ?? '');
        $line['qty'] = ($raw['qty'] ?? $raw['quantity'] ?? 1) + 0;
        $line['unitPrice'] = ($raw['unitPrice'] ?? $raw['price'] ?? 0) + 0;
        $line['vatRate'] = isset($raw['vatRate']) ? $raw['vatRate'] + 0 : 15;
        $line['discountPercent'] = isset($raw['discountPercent'])
            ? $raw['discountPercent'] + 0
            : (($raw['discountRate'] ?? 0) + 0);
        return $line;
    }

    /**
     * Compute per-line amounts and invoice totals (frozen money math:
     * round half-up to 2 decimals at each stated step).
     *
     * @return array{lines:array<int,array<string,mixed>>,subtotal:float,totalVat:float,totalDiscount:float,grandTotal:float}
     */
    public static function computeTotals(array $invoice): array
    {
        $lines = [];
        foreach (self::invoiceItems($invoice) as $raw) {
            $line = self::normalizeLine(is_array($raw) ? $raw : []);
            $gross = self::round2($line['qty'] * $line['unitPrice']);
            $discountAmount = self::round2($gross * $line['discountPercent'] / 100);
            $taxable = self::round2($gross - $discountAmount);
            $vatAmount = self::round2($taxable * $line['vatRate'] / 100);
            $lineTotal = self::round2($taxable + $vatAmount);
            $line['gross'] = $gross;
            $line['discountAmount'] = $discountAmount;
            $line['taxable'] = $taxable;
            $line['vatAmount'] = $vatAmount;
            $line['lineTotal'] = $lineTotal;
            $lines[] = $line;
        }

        $subtotal = self::round2(array_sum(array_column($lines, 'taxable')));
        $totalVat = self::round2(array_sum(array_column($lines, 'vatAmount')));
        $totalDiscount = self::round2(array_sum(array_column($lines, 'discountAmount')));
        $grandTotal = self::round2($subtotal + $totalVat);

        return [
            'lines' => $lines,
            'subtotal' => $subtotal,
            'totalVat' => $totalVat,
            'totalDiscount' => $totalDiscount,
            'grandTotal' => $grandTotal,
        ];
    }

    // ------------------------------------------------------ amount in words

    /**
     * Spell an integer in Arabic words. Supports 0..999,999,999,999.
     *
     * @throws InvalidArgumentException outside the range or for non-integers
     */
    public static function numberToArabicWords(int|float $value): string
    {
        if (is_float($value) && floor($value) !== $value) {
            throw new InvalidArgumentException('numberToArabicWords: value must be an integer');
        }
        $n = (int) $value;
        if ($n < 0 || $n > 999999999999) {
            throw new InvalidArgumentException('numberToArabicWords: value must be between 0 and 999999999999');
        }
        if ($n === 0) {
            return 'صفر';
        }

        $groups = [];
        $remaining = $n;
        for ($scale = 0; $scale < 4 && $remaining > 0; $scale++) {
            $group = $remaining % 1000;
            if ($group > 0) {
                array_unshift($groups, $scale === 0 ? self::wordsUnder1000($group) : self::scaledGroup($group, $scale));
            }
            $remaining = intdiv($remaining, 1000);
        }
        return implode(' و', $groups);
    }

    private static function wordsUnder100(int $n): string
    {
        $ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
        $tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
        if ($n < 10) {
            return $ones[$n];
        }
        if ($n === 10) {
            return 'عشرة';
        }
        if ($n === 11) {
            return 'أحد عشر';
        }
        if ($n === 12) {
            return 'اثنا عشر';
        }
        if ($n < 20) {
            return $ones[$n - 10] . ' عشر';
        }
        $ten = intdiv($n, 10);
        $unit = $n % 10;
        return $unit === 0 ? $tens[$ten] : $ones[$unit] . ' و' . $tens[$ten];
    }

    private static function wordsUnder1000(int $n): string
    {
        $hundreds = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة'];
        $hundred = intdiv($n, 100);
        $rest = $n % 100;
        $parts = [];
        if ($hundred > 0) {
            $parts[] = $hundreds[$hundred];
        }
        if ($rest > 0) {
            $parts[] = self::wordsUnder100($rest);
        }
        return implode(' و', $parts);
    }

    private static function scaledGroup(int $group, int $scaleIndex): string
    {
        $scales = [
            1 => ['ألف', 'ألفان', 'آلاف', 'ألفاً'],
            2 => ['مليون', 'مليونان', 'ملايين', 'مليوناً'],
            3 => ['مليار', 'ملياران', 'مليارات', 'ملياراً'],
        ];
        [$singular, $dual, $plural, $accusative] = $scales[$scaleIndex];
        if ($group === 1) {
            return $singular;
        }
        if ($group === 2) {
            return $dual;
        }
        if ($group >= 3 && $group <= 10) {
            return self::wordsUnder1000($group) . ' ' . $plural;
        }
        if ($group >= 11 && $group <= 99) {
            return self::wordsUnder1000($group) . ' ' . $accusative;
        }
        $words = $group === 200 ? 'مئتا' : self::wordsUnder1000($group);
        $rest = $group % 100;
        $form = ($rest >= 11 && $rest <= 99) ? $accusative : $singular;
        return $words . ' ' . $form;
    }

    /**
     * Spell a money amount in Arabic, cheque style (SAR or EGP).
     *
     * @throws InvalidArgumentException for negative amounts / unknown currency
     */
    public static function tafqeet(int|float $amount, string $currency = 'SAR'): string
    {
        $currencies = [
            'SAR' => [
                'nameForms' => ['ريال سعودي', 'ريالان سعوديان', 'ريالات سعودية', 'ريالاً سعودياً'],
                'subunitForms' => ['one' => 'هللة واحدة', 'two' => 'هللتان', 'plural' => 'هللات', 'accusative' => 'هللة', 'singular' => 'هللة'],
                'subunitFactor' => 100,
            ],
            'EGP' => [
                'nameForms' => ['جنيه مصري', 'جنيهان مصريان', 'جنيهات مصرية', 'جنيهاً مصرياً'],
                'subunitForms' => ['one' => 'قرش واحد', 'two' => 'قرشان', 'plural' => 'قروش', 'accusative' => 'قرشاً', 'singular' => 'قرش'],
                'subunitFactor' => 100,
            ],
        ];
        $code = strtoupper($currency);
        $info = $currencies[$code] ?? null;
        if ($info === null) {
            throw new InvalidArgumentException('tafqeet: unknown currency "' . $code . '"');
        }
        if ($amount < 0) {
            throw new InvalidArgumentException('tafqeet: amount must not be negative');
        }

        $factor = $info['subunitFactor'];
        $totalMinor = (int) round((float) $amount * $factor);
        $intPart = intdiv($totalMinor, $factor);
        $sub = $totalMinor % $factor;

        if ($intPart === 0 && $sub === 0) {
            return 'فقط صفر ' . $info['nameForms'][0] . ' لا غير';
        }

        $parts = [];
        if ($intPart > 0) {
            [$singularNom, $dual, $plural, $accusative] = $info['nameForms'];
            if ($intPart === 1) {
                $parts[] = $singularNom . ' واحد';
            } elseif ($intPart === 2) {
                $parts[] = $dual;
            } else {
                $rest = $intPart % 100;
                $form = ($rest >= 3 && $rest <= 10) ? $plural : (($rest >= 11 && $rest <= 99) ? $accusative : $singularNom);
                $parts[] = self::numberToArabicWords($intPart) . ' ' . $form;
            }
        }
        if ($sub > 0) {
            $sf = $info['subunitForms'];
            if ($sub === 1) {
                $parts[] = $sf['one'];
            } elseif ($sub === 2) {
                $parts[] = $sf['two'];
            } elseif ($sub >= 3 && $sub <= 10) {
                $parts[] = self::numberToArabicWords($sub) . ' ' . $sf['plural'];
            } elseif ($sub >= 11 && $sub <= 99) {
                $parts[] = self::numberToArabicWords($sub) . ' ' . $sf['accusative'];
            } else {
                $parts[] = self::numberToArabicWords($sub) . ' ' . $sf['singular'];
            }
        }

        return 'فقط ' . implode(' و', $parts) . ' لا غير';
    }

    /**
     * Build a computed invoice: normalized date/time, computed totals and
     * the grand total in Arabic words.
     *
     * @return array<string, mixed>
     */
    public static function createInvoice(array $input): array
    {
        $totals = self::computeTotals($input);
        $parts = self::invoiceDateParts($input);
        $currency = (string) ($input['currency'] ?? 'SAR');
        try {
            $amountInWords = self::tafqeet($totals['grandTotal'], $currency);
        } catch (InvalidArgumentException) {
            $amountInWords = '';
        }
        $invoice = $input;
        $invoice['number'] = $input['number'] ?? '';
        $invoice['date'] = $parts['date'];
        $invoice['time'] = $parts['time'];
        $invoice['timestamp'] = $parts['timestamp'];
        $invoice['seller'] = $input['seller'] ?? [];
        $invoice['buyer'] = $input['buyer'] ?? [];
        $invoice['currency'] = $currency;
        $invoice['lines'] = $totals['lines'];
        $invoice['items'] = $totals['lines'];
        $invoice['subtotal'] = $totals['subtotal'];
        $invoice['totalVat'] = $totals['totalVat'];
        $invoice['totalDiscount'] = $totals['totalDiscount'];
        $invoice['grandTotal'] = $totals['grandTotal'];
        $invoice['amountInWords'] = $amountInWords;
        return $invoice;
    }

    // ------------------------------------------------------------- hashing

    public static function sha256Hex(string $text): string
    {
        return hash('sha256', $text);
    }

    public static function sha256Base64(string $text): string
    {
        return base64_encode(hash('sha256', $text, true));
    }

    // ------------------------------------------------------- ZATCA Phase 1

    /** Saudi VAT rule: 15 digits, starts and ends with 3. Never throws. */
    public static function validateSaudiVat(mixed $value): bool
    {
        return preg_match('/^3\d{13}3$/', (string) ($value ?? '')) === 1;
    }

    /** @param array<int, array{0:int,1:string}> $pairs */
    public static function tlvEncode(array $pairs): string
    {
        $bytes = '';
        foreach ($pairs as [$tag, $value]) {
            $value = (string) $value;
            if (strlen($value) > 255) {
                throw new InvalidArgumentException('tlvEncode: value for tag ' . $tag . ' exceeds 255 UTF-8 bytes');
            }
            $bytes .= chr($tag) . chr(strlen($value)) . $value;
        }
        return base64_encode($bytes);
    }

    /**
     * @return array<int, array{0:int,1:string}>
     * @throws InvalidArgumentException when the seller VAT is invalid
     */
    public static function zatcaPhase1Pairs(array $invoice): array
    {
        $seller = $invoice['seller'] ?? [];
        $vatNumber = (string) ($seller['vatNumber'] ?? $seller['taxId'] ?? '');
        if (!self::validateSaudiVat($vatNumber)) {
            throw new InvalidArgumentException('buildZatcaQr: invalid Saudi VAT number "' . $vatNumber . '"');
        }
        $totals = self::computeTotals($invoice);
        $parts = self::invoiceDateParts($invoice);
        return [
            [1, (string) ($seller['name'] ?? '')],
            [2, $vatNumber],
            [3, $parts['timestamp']],
            [4, self::formatMoney($totals['grandTotal'])],
            [5, self::formatMoney($totals['totalVat'])],
        ];
    }

    /**
     * ZATCA Phase 1 QR payload (base64 TLV, tags 1-5).
     *
     * @throws InvalidArgumentException when the seller VAT is invalid
     */
    public static function buildZatcaQr(array $invoice): string
    {
        return self::tlvEncode(self::zatcaPhase1Pairs($invoice));
    }

    /**
     * Parse a Phase 1 or Phase 2 QR payload. Returns the tag fields
     * (including invoiceHash/signature/publicKey/certSignature when tags
     * 6-9 are present), or null on any malformed input.
     *
     * @return array<string, string>|null
     */
    public static function parseZatcaQr(mixed $base64): ?array
    {
        $cleaned = preg_replace('/\s/', '', (string) ($base64 ?? ''));
        if ($cleaned === '' || strlen($cleaned) % 4 !== 0) {
            return null;
        }
        if (preg_match('/^[A-Za-z0-9+\/]*={0,2}$/', $cleaned) !== 1) {
            return null;
        }
        $bytes = base64_decode($cleaned, true);
        if ($bytes === false) {
            return null;
        }

        $fields = [];
        $offset = 0;
        $length = strlen($bytes);
        while ($offset < $length) {
            if ($offset + 1 >= $length) {
                return null;
            }
            $tag = ord($bytes[$offset]);
            $valueLength = ord($bytes[$offset + 1]);
            $start = $offset + 2;
            $end = $start + $valueLength;
            if ($end > $length) {
                return null;
            }
            $name = self::TAG_NAMES[$tag] ?? null;
            if ($name !== null) {
                if (isset($fields[$name])) {
                    return null;
                }
                $value = substr($bytes, $start, $valueLength);
                if (!mb_check_encoding($value, 'UTF-8')) {
                    return null;
                }
                $fields[$name] = $value;
            }
            $offset = $end;
        }
        foreach (['sellerName', 'vatNumber', 'timestamp', 'invoiceTotal', 'vatTotal'] as $required) {
            if (!isset($fields[$required])) {
                return null;
            }
        }
        return $fields;
    }

    // ------------------------------------------------------- ZATCA Phase 2

    public static function escapeXml(mixed $value): string
    {
        return strtr((string) ($value ?? ''), [
            '&' => '&amp;',
            '<' => '&lt;',
            '>' => '&gt;',
            '"' => '&quot;',
            "'" => '&apos;',
        ]);
    }

    private static function generateUuid(): string
    {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0f) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3f) | 0x80);
        $hex = bin2hex($bytes);
        return substr($hex, 0, 8) . '-' . substr($hex, 8, 4) . '-' . substr($hex, 12, 4)
            . '-' . substr($hex, 16, 4) . '-' . substr($hex, 20, 12);
    }

    /** @param string[] $lines */
    private static function postalAddressLines(array &$lines, int $level, mixed $address, ?string $defaultCountry): void
    {
        $addr = is_array($address) ? $address : [];
        $hasAny = !empty($addr['street']) || !empty($addr['city']) || !empty($addr['postalCode'])
            || !empty($addr['country']) || $defaultCountry !== null;
        if (!$hasAny) {
            return;
        }
        $pad = str_repeat('  ', $level);
        $pad1 = str_repeat('  ', $level + 1);
        $lines[] = $pad . '<cac:PostalAddress>';
        if (!empty($addr['street'])) {
            $lines[] = $pad1 . '<cbc:StreetName>' . self::escapeXml($addr['street']) . '</cbc:StreetName>';
        }
        if (!empty($addr['city'])) {
            $lines[] = $pad1 . '<cbc:CityName>' . self::escapeXml($addr['city']) . '</cbc:CityName>';
        }
        if (!empty($addr['postalCode'])) {
            $lines[] = $pad1 . '<cbc:PostalZone>' . self::escapeXml($addr['postalCode']) . '</cbc:PostalZone>';
        }
        $country = $addr['country'] ?? $defaultCountry;
        if ($country) {
            $lines[] = $pad1 . '<cac:Country>';
            $lines[] = str_repeat('  ', $level + 2) . '<cbc:IdentificationCode>' . self::escapeXml($country) . '</cbc:IdentificationCode>';
            $lines[] = $pad1 . '</cac:Country>';
        }
        $lines[] = $pad . '</cac:PostalAddress>';
    }

    /** @param string[] $lines */
    private static function partyTaxSchemeLines(array &$lines, int $level, string $vatNumber): void
    {
        if ($vatNumber === '') {
            return;
        }
        $pad = str_repeat('  ', $level);
        $pad1 = str_repeat('  ', $level + 1);
        $lines[] = $pad . '<cac:PartyTaxScheme>';
        $lines[] = $pad1 . '<cbc:CompanyID>' . self::escapeXml($vatNumber) . '</cbc:CompanyID>';
        $lines[] = $pad1 . '<cac:TaxScheme>';
        $lines[] = str_repeat('  ', $level + 2) . '<cbc:ID>VAT</cbc:ID>';
        $lines[] = $pad1 . '</cac:TaxScheme>';
        $lines[] = $pad . '</cac:PartyTaxScheme>';
    }

    /** @param string[] $lines */
    private static function taxCategoryLines(array &$lines, int $level, int|float $vatRate): void
    {
        $pad = str_repeat('  ', $level);
        $lines[] = $pad . '<cbc:ID>' . ((float) $vatRate === 0.0 ? 'Z' : 'S') . '</cbc:ID>';
        $lines[] = $pad . '<cbc:Percent>' . self::formatMoney($vatRate) . '</cbc:Percent>';
        $lines[] = $pad . '<cac:TaxScheme>';
        $lines[] = str_repeat('  ', $level + 1) . '<cbc:ID>VAT</cbc:ID>';
        $lines[] = $pad . '</cac:TaxScheme>';
    }

    /**
     * Build a UBL 2.1 Invoice XML string (sandbox-grade Phase 2 shape).
     * Byte-identical to the JS port for the same input.
     *
     * $opts: ['icv' => 1, 'previousInvoiceHash' => INITIAL_PIH,
     *         'uuid' => generated, 'invoiceType' => 'simplified'|'standard']
     */
    public static function buildUblXml(array $invoice, array $opts = []): string
    {
        $totals = self::computeTotals($invoice);
        $parts = self::invoiceDateParts($invoice);
        $currency = (string) ($invoice['currency'] ?? 'SAR');
        $invoiceType = ($opts['invoiceType'] ?? '') === 'standard' ? 'standard' : 'simplified';
        $profileId = $invoiceType === 'standard' ? 'clearance:1.0' : 'reporting:1.0';
        $typeCodeName = $invoiceType === 'standard' ? '0100000' : '0200000';
        $uuid = !empty($opts['uuid']) ? (string) $opts['uuid'] : self::generateUuid();
        $icv = $opts['icv'] ?? 1;
        $pih = !empty($opts['previousInvoiceHash']) ? (string) $opts['previousInvoiceHash'] : self::INITIAL_PIH;

        $seller = $invoice['seller'] ?? [];
        $buyer = $invoice['buyer'] ?? [];
        $sellerVat = (string) ($seller['vatNumber'] ?? $seller['taxId'] ?? '');
        $buyerVat = (string) ($buyer['vatNumber'] ?? $buyer['taxId'] ?? '');
        $cur = self::escapeXml($currency);

        // One TaxSubtotal per distinct VAT rate, in first-seen order.
        $groups = [];
        foreach ($totals['lines'] as $line) {
            $key = (string) $line['vatRate'];
            if (!isset($groups[$key])) {
                $groups[$key] = ['vatRate' => $line['vatRate'], 'taxable' => 0.0, 'vatAmount' => 0.0];
            }
            $groups[$key]['taxable'] = self::round2($groups[$key]['taxable'] + $line['taxable']);
            $groups[$key]['vatAmount'] = self::round2($groups[$key]['vatAmount'] + $line['vatAmount']);
        }

        $lines = [];
        $lines[] = '<?xml version="1.0" encoding="UTF-8"?>';
        $lines[] = '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">';
        $lines[] = '  <cbc:ProfileID>' . $profileId . '</cbc:ProfileID>';
        $lines[] = '  <cbc:ID>' . self::escapeXml($invoice['number'] ?? '') . '</cbc:ID>';
        $lines[] = '  <cbc:UUID>' . self::escapeXml($uuid) . '</cbc:UUID>';
        $lines[] = '  <cbc:IssueDate>' . self::escapeXml($parts['date']) . '</cbc:IssueDate>';
        $lines[] = '  <cbc:IssueTime>' . self::escapeXml($parts['time']) . '</cbc:IssueTime>';
        $lines[] = '  <cbc:InvoiceTypeCode name="' . $typeCodeName . '">388</cbc:InvoiceTypeCode>';
        $lines[] = '  <cbc:DocumentCurrencyCode>' . $cur . '</cbc:DocumentCurrencyCode>';
        $lines[] = '  <cbc:TaxCurrencyCode>' . $cur . '</cbc:TaxCurrencyCode>';

        $lines[] = '  <cac:AdditionalDocumentReference>';
        $lines[] = '    <cbc:ID>ICV</cbc:ID>';
        $lines[] = '    <cbc:UUID>' . self::escapeXml($icv) . '</cbc:UUID>';
        $lines[] = '  </cac:AdditionalDocumentReference>';

        $lines[] = '  <cac:AdditionalDocumentReference>';
        $lines[] = '    <cbc:ID>PIH</cbc:ID>';
        $lines[] = '    <cac:Attachment>';
        $lines[] = '      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">' . self::escapeXml($pih) . '</cbc:EmbeddedDocumentBinaryObject>';
        $lines[] = '    </cac:Attachment>';
        $lines[] = '  </cac:AdditionalDocumentReference>';

        $lines[] = '  <cac:AccountingSupplierParty>';
        $lines[] = '    <cac:Party>';
        self::postalAddressLines($lines, 3, $seller['address'] ?? null, 'SA');
        self::partyTaxSchemeLines($lines, 3, $sellerVat);
        if (!empty($seller['name'])) {
            $lines[] = '      <cac:PartyLegalEntity>';
            $lines[] = '        <cbc:RegistrationName>' . self::escapeXml($seller['name']) . '</cbc:RegistrationName>';
            $lines[] = '      </cac:PartyLegalEntity>';
        }
        $lines[] = '    </cac:Party>';
        $lines[] = '  </cac:AccountingSupplierParty>';

        $lines[] = '  <cac:AccountingCustomerParty>';
        $lines[] = '    <cac:Party>';
        if (isset($buyer['address'])) {
            self::postalAddressLines($lines, 3, $buyer['address'], null);
        }
        self::partyTaxSchemeLines($lines, 3, $buyerVat);
        if (!empty($buyer['name'])) {
            $lines[] = '      <cac:PartyLegalEntity>';
            $lines[] = '        <cbc:RegistrationName>' . self::escapeXml($buyer['name']) . '</cbc:RegistrationName>';
            $lines[] = '      </cac:PartyLegalEntity>';
        }
        $lines[] = '    </cac:Party>';
        $lines[] = '  </cac:AccountingCustomerParty>';

        $lines[] = '  <cac:TaxTotal>';
        $lines[] = '    <cbc:TaxAmount currencyID="' . $cur . '">' . self::formatMoney($totals['totalVat']) . '</cbc:TaxAmount>';
        foreach ($groups as $group) {
            $lines[] = '    <cac:TaxSubtotal>';
            $lines[] = '      <cbc:TaxableAmount currencyID="' . $cur . '">' . self::formatMoney($group['taxable']) . '</cbc:TaxableAmount>';
            $lines[] = '      <cbc:TaxAmount currencyID="' . $cur . '">' . self::formatMoney($group['vatAmount']) . '</cbc:TaxAmount>';
            $lines[] = '      <cac:TaxCategory>';
            self::taxCategoryLines($lines, 4, $group['vatRate']);
            $lines[] = '      </cac:TaxCategory>';
            $lines[] = '    </cac:TaxSubtotal>';
        }
        $lines[] = '  </cac:TaxTotal>';

        $lines[] = '  <cac:LegalMonetaryTotal>';
        $lines[] = '    <cbc:LineExtensionAmount currencyID="' . $cur . '">' . self::formatMoney($totals['subtotal']) . '</cbc:LineExtensionAmount>';
        $lines[] = '    <cbc:TaxExclusiveAmount currencyID="' . $cur . '">' . self::formatMoney($totals['subtotal']) . '</cbc:TaxExclusiveAmount>';
        $lines[] = '    <cbc:TaxInclusiveAmount currencyID="' . $cur . '">' . self::formatMoney($totals['grandTotal']) . '</cbc:TaxInclusiveAmount>';
        $lines[] = '    <cbc:AllowanceTotalAmount currencyID="' . $cur . '">' . self::formatMoney($totals['totalDiscount']) . '</cbc:AllowanceTotalAmount>';
        $lines[] = '    <cbc:PayableAmount currencyID="' . $cur . '">' . self::formatMoney($totals['grandTotal']) . '</cbc:PayableAmount>';
        $lines[] = '  </cac:LegalMonetaryTotal>';

        foreach ($totals['lines'] as $index => $line) {
            $lines[] = '  <cac:InvoiceLine>';
            $lines[] = '    <cbc:ID>' . ($index + 1) . '</cbc:ID>';
            $lines[] = '    <cbc:InvoicedQuantity unitCode="PCE">' . self::formatQty($line['qty']) . '</cbc:InvoicedQuantity>';
            $lines[] = '    <cbc:LineExtensionAmount currencyID="' . $cur . '">' . self::formatMoney($line['taxable']) . '</cbc:LineExtensionAmount>';
            $lines[] = '    <cac:TaxTotal>';
            $lines[] = '      <cbc:TaxAmount currencyID="' . $cur . '">' . self::formatMoney($line['vatAmount']) . '</cbc:TaxAmount>';
            $lines[] = '      <cbc:RoundingAmount currencyID="' . $cur . '">' . self::formatMoney($line['lineTotal']) . '</cbc:RoundingAmount>';
            $lines[] = '    </cac:TaxTotal>';
            if ($line['discountPercent'] > 0) {
                $lines[] = '    <cac:AllowanceCharge>';
                $lines[] = '      <cbc:ChargeIndicator>false</cbc:ChargeIndicator>';
                $lines[] = '      <cbc:Amount currencyID="' . $cur . '">' . self::formatMoney($line['discountAmount']) . '</cbc:Amount>';
                $lines[] = '    </cac:AllowanceCharge>';
            }
            $lines[] = '    <cac:Item>';
            $lines[] = '      <cbc:Name>' . self::escapeXml($line['name']) . '</cbc:Name>';
            $lines[] = '      <cac:ClassifiedTaxCategory>';
            self::taxCategoryLines($lines, 4, $line['vatRate']);
            $lines[] = '      </cac:ClassifiedTaxCategory>';
            $lines[] = '    </cac:Item>';
            $lines[] = '    <cac:Price>';
            $lines[] = '      <cbc:PriceAmount currencyID="' . $cur . '">' . self::formatMoney($line['unitPrice']) . '</cbc:PriceAmount>';
            $lines[] = '    </cac:Price>';
            $lines[] = '  </cac:InvoiceLine>';
        }

        $lines[] = '</Invoice>';
        return implode("\n", $lines) . "\n";
    }

    /**
     * Invoice hash: SHA-256 hex of the XML exactly as emitted.
     * Sandbox simplification — real ZATCA hashing uses C14N over the
     * signed document with UBLExtensions removed.
     */
    public static function hashInvoice(string $xml): string
    {
        return self::sha256Hex($xml);
    }

    /** PIH value for the next invoice: base64 of the raw SHA-256 of this XML. */
    public static function pihOf(string $xml): string
    {
        return self::sha256Base64($xml);
    }

    private static function replaceFirst(string $text, string $search, string $replacement): string
    {
        $index = strpos($text, $search);
        if ($index === false) {
            return $text;
        }
        return substr($text, 0, $index) . $replacement . substr($text, $index + strlen($search));
    }

    /**
     * MOCK signer (sandbox only). Returns ['signedXml', 'signatureValue',
     * 'certificateHash', 'invoiceHash', 'publicKey', 'certSignature',
     * 'mock' => true]. signatureValue is base64(SHA-256(xml .
     * 'ROEIA-MOCK')) — deterministic and clearly not a real signature.
     * NOT ZATCA-compliant; no CSID. $opts['certificatePem'] only changes
     * certificateHash.
     *
     * @return array<string, mixed>
     */
    public static function signInvoiceMock(string $xml, array $opts = []): array
    {
        $signatureValue = self::sha256Base64($xml . 'ROEIA-MOCK');
        $certificateHash = self::sha256Hex((string) ($opts['certificatePem'] ?? 'ROEIA-MOCK-CERTIFICATE'));
        $invoiceHash = self::pihOf($xml);
        $publicKey = base64_encode('ROEIA-MOCK-KEY');
        $certSignature = self::sha256Base64('ROEIA-MOCK-CERT-SIGNATURE');

        $extensions = implode("\n", [
            '  <ext:UBLExtensions>',
            '    <ext:UBLExtension>',
            '      <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>',
            '      <ext:ExtensionContent>',
            '        <!-- MOCK signature (sandbox only): not ZATCA-compliant, no CSID. -->',
            '        <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#">',
            '          <ds:SignatureValue>' . $signatureValue . '</ds:SignatureValue>',
            '          <ds:KeyInfo>',
            '            <ds:X509Data>',
            '              <ds:X509Certificate>ROEIA-MOCK-CERTIFICATE</ds:X509Certificate>',
            '            </ds:X509Data>',
            '          </ds:KeyInfo>',
            '        </ds:Signature>',
            '      </ext:ExtensionContent>',
            '    </ext:UBLExtension>',
            '  </ext:UBLExtensions>',
        ]);

        $signatureBlock = implode("\n", [
            '  <cac:Signature>',
            '    <cbc:ID>urn:oasis:names:specification:signature:1</cbc:ID>',
            '    <cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod>',
            '  </cac:Signature>',
        ]);

        $signedXml = self::replaceFirst(
            $xml,
            '<Invoice xmlns=',
            '<Invoice xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns='
        );
        $invoicePos = strpos($signedXml, '<Invoice');
        $rootEnd = $invoicePos === false ? false : strpos($signedXml, ">\n", $invoicePos);
        if ($rootEnd !== false) {
            $signedXml = substr($signedXml, 0, $rootEnd + 2) . $extensions . "\n" . substr($signedXml, $rootEnd + 2);
        }
        $signedXml = self::replaceFirst($signedXml, "\n</Invoice>", "\n" . $signatureBlock . "\n</Invoice>");

        return [
            'signedXml' => $signedXml,
            'signatureValue' => $signatureValue,
            'certificateHash' => $certificateHash,
            'invoiceHash' => $invoiceHash,
            'publicKey' => $publicKey,
            'certSignature' => $certSignature,
            'mock' => true,
        ];
    }

    /**
     * ZATCA Phase 2 QR payload (sandbox-grade): tags 1-5 plus tag 6
     * invoice hash, tag 7 signature, tag 8 public key and tag 9
     * certificate signature (all base64, mock values from the signer).
     *
     * @throws InvalidArgumentException when the seller VAT is invalid
     */
    public static function buildZatcaQrPhase2(array $invoice, array $signed): string
    {
        $pairs = self::zatcaPhase1Pairs($invoice);
        $invoiceHash = $signed['invoiceHash'] ?? self::pihOf((string) ($signed['signedXml'] ?? ''));
        $pairs[] = [6, (string) $invoiceHash];
        $pairs[] = [7, (string) ($signed['signatureValue'] ?? '')];
        $pairs[] = [8, (string) ($signed['publicKey'] ?? base64_encode('ROEIA-MOCK-KEY'))];
        $pairs[] = [9, (string) ($signed['certSignature'] ?? self::sha256Base64('ROEIA-MOCK-CERT-SIGNATURE'))];
        return self::tlvEncode($pairs);
    }

    // ------------------------------------------------------------------ ETA

    /** @return array<string, string> */
    private static function etaAddress(mixed $address, bool $includeBranch): array
    {
        $addr = is_array($address) ? $address : [];
        $out = [];
        if ($includeBranch) {
            $out['branchID'] = (string) ($addr['branchID'] ?? '0');
        }
        $out['country'] = (string) ($addr['country'] ?? 'EG');
        if (!empty($addr['governate'])) {
            $out['governate'] = (string) $addr['governate'];
        }
        if (!empty($addr['regionCity'])) {
            $out['regionCity'] = (string) $addr['regionCity'];
        }
        if (!empty($addr['street'])) {
            $out['street'] = (string) $addr['street'];
        }
        if (!empty($addr['buildingNumber'])) {
            $out['buildingNumber'] = (string) $addr['buildingNumber'];
        }
        return $out;
    }

    /**
     * Build an ETA invoice JSON document (documentType "I", version
     * "1.0") from a kit invoice.
     *
     * @return array<string, mixed>
     */
    public static function buildEtaDocument(array $invoice): array
    {
        $totals = self::computeTotals($invoice);
        $parts = self::invoiceDateParts($invoice);
        $seller = $invoice['seller'] ?? [];
        $buyer = $invoice['buyer'] ?? [];

        $invoiceLines = [];
        foreach ($totals['lines'] as $index => $line) {
            $itemCode = (string) ($line['itemCode'] ?? 'EGS-' . str_pad((string) ($index + 1), 3, '0', STR_PAD_LEFT));
            $invoiceLines[] = [
                'description' => $line['name'],
                'itemType' => 'EGS',
                'itemCode' => $itemCode,
                'unitType' => (string) ($line['unitType'] ?? 'EA'),
                'quantity' => $line['qty'],
                'internalCode' => (string) ($line['internalCode'] ?? $itemCode),
                'salesTotal' => $line['gross'],
                'total' => $line['lineTotal'],
                'valueDifference' => 0,
                'totalTaxableFees' => 0,
                'netTotal' => $line['taxable'],
                'itemsDiscount' => $line['discountAmount'],
                'unitValue' => ['currencySold' => 'EGP', 'amountEGP' => $line['unitPrice']],
                'discount' => ['rate' => $line['discountPercent'], 'amount' => $line['discountAmount']],
                'taxableItems' => [
                    ['taxType' => 'T1', 'amount' => $line['vatAmount'], 'subType' => 'V009', 'rate' => $line['vatRate']],
                ],
            ];
        }

        $receiver = [
            'type' => (string) ($buyer['type'] ?? 'B'),
            'name' => (string) ($buyer['name'] ?? ''),
            'address' => self::etaAddress($buyer['address'] ?? null, false),
        ];
        $buyerId = $buyer['taxId'] ?? $buyer['vatNumber'] ?? null;
        if ($buyerId) {
            $receiver['id'] = (string) $buyerId;
        }

        $doc = [
            'issuer' => [
                'type' => 'B',
                'id' => (string) ($seller['taxId'] ?? $seller['vatNumber'] ?? ''),
                'name' => (string) ($seller['name'] ?? ''),
                'address' => self::etaAddress($seller['address'] ?? null, true),
            ],
            'receiver' => $receiver,
            'documentType' => 'I',
            'documentTypeVersion' => '1.0',
            'dateTimeIssued' => $parts['timestamp'],
            'taxpayerActivityCode' => (string) ($invoice['activityCode'] ?? '6201'),
            'internalID' => (string) ($invoice['number'] ?? ''),
            'invoiceLines' => $invoiceLines,
            'totalDiscountAmount' => $totals['totalDiscount'],
            'totalSalesAmount' => self::round2($totals['subtotal'] + $totals['totalDiscount']),
            'netAmount' => $totals['subtotal'],
            'totalAmount' => $totals['grandTotal'],
            'extraDiscountAmount' => 0,
            'totalItemsDiscountAmount' => $totals['totalDiscount'],
            'taxTotals' => [['taxType' => 'T1', 'amount' => $totals['totalVat']]],
        ];
        if (!empty($invoice['purchaseOrderReference'])) {
            $doc['purchaseOrderReference'] = (string) $invoice['purchaseOrderReference'];
        }
        return $doc;
    }

    private static function closeTo(mixed $a, mixed $b): bool
    {
        if (!is_numeric($a) || !is_numeric($b)) {
            return false;
        }
        return abs((float) $a - (float) $b) <= 0.01;
    }

    /**
     * Validate an ETA document locally: required fields, issuer tax id
     * (9 digits), and totals consistency recomputed from the lines.
     *
     * @return array{valid:bool,errors:string[]}
     */
    public static function validateEtaDocument(mixed $doc): array
    {
        $errors = [];
        if (!is_array($doc)) {
            return ['valid' => false, 'errors' => ['document must be an object']];
        }

        $issuer = $doc['issuer'] ?? [];
        if (preg_match('/^\d{9}$/', (string) ($issuer['id'] ?? '')) !== 1) {
            $errors[] = 'issuer.id must be 9 digits';
        }
        if (empty($issuer['name'])) {
            $errors[] = 'issuer.name is required';
        }
        if (empty($issuer['type'])) {
            $errors[] = 'issuer.type is required';
        }

        $receiver = $doc['receiver'] ?? [];
        if (empty($receiver['name'])) {
            $errors[] = 'receiver.name is required';
        }
        if (empty($receiver['type'])) {
            $errors[] = 'receiver.type is required';
        }

        if (($doc['documentType'] ?? null) !== 'I') {
            $errors[] = 'documentType must be "I"';
        }
        if (empty($doc['documentTypeVersion'])) {
            $errors[] = 'documentTypeVersion is required';
        }
        if (preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/', (string) ($doc['dateTimeIssued'] ?? '')) !== 1) {
            $errors[] = 'dateTimeIssued must be ISO 8601 UTC';
        }
        if (empty($doc['internalID'])) {
            $errors[] = 'internalID is required';
        }
        if (empty($doc['taxpayerActivityCode'])) {
            $errors[] = 'taxpayerActivityCode is required';
        }

        $lines = isset($doc['invoiceLines']) && is_array($doc['invoiceLines']) ? $doc['invoiceLines'] : [];
        if ($lines === []) {
            $errors[] = 'invoiceLines must not be empty';
        }

        $sumSales = 0.0;
        $sumNet = 0.0;
        $sumDiscount = 0.0;
        $sumTax = 0.0;
        $sumTotal = 0.0;

        foreach ($lines as $i => $line) {
            $label = 'invoiceLines[' . $i . ']';
            if (empty($line['description'])) {
                $errors[] = $label . '.description is required';
            }
            $qty = $line['quantity'] ?? null;
            $unitPrice = $line['unitValue']['amountEGP'] ?? null;
            if (!is_numeric($qty) || (float) $qty <= 0) {
                $errors[] = $label . '.quantity must be positive';
            }
            if (!is_numeric($unitPrice)) {
                $errors[] = $label . '.unitValue.amountEGP is required';
            }

            $gross = self::round2((float) ($qty ?? 0) * (float) ($unitPrice ?? 0));
            if (!self::closeTo($line['salesTotal'] ?? null, $gross)) {
                $errors[] = $label . '.salesTotal does not match quantity * unitValue';
            }
            $discountAmount = (float) ($line['itemsDiscount'] ?? 0);
            $net = self::round2($gross - $discountAmount);
            if (!self::closeTo($line['netTotal'] ?? null, $net)) {
                $errors[] = $label . '.netTotal does not match salesTotal - itemsDiscount';
            }

            $lineTax = 0.0;
            $taxableItems = isset($line['taxableItems']) && is_array($line['taxableItems']) ? $line['taxableItems'] : [];
            foreach ($taxableItems as $item) {
                $expectedTax = self::round2($net * (float) ($item['rate'] ?? 0) / 100);
                if (!self::closeTo($item['amount'] ?? null, $expectedTax)) {
                    $errors[] = $label . '.taxableItems amount does not match netTotal * rate';
                }
                $lineTax = self::round2($lineTax + (float) ($item['amount'] ?? 0));
            }
            if (!self::closeTo($line['total'] ?? null, self::round2($net + $lineTax))) {
                $errors[] = $label . '.total does not match netTotal + tax';
            }

            $sumSales = self::round2($sumSales + (float) ($line['salesTotal'] ?? 0));
            $sumNet = self::round2($sumNet + (float) ($line['netTotal'] ?? 0));
            $sumDiscount = self::round2($sumDiscount + $discountAmount);
            $sumTax = self::round2($sumTax + $lineTax);
            $sumTotal = self::round2($sumTotal + (float) ($line['total'] ?? 0));
        }

        if ($lines !== []) {
            if (!self::closeTo($doc['totalSalesAmount'] ?? null, $sumSales)) {
                $errors[] = 'totalSalesAmount does not match sum of salesTotal';
            }
            if (!self::closeTo($doc['netAmount'] ?? null, $sumNet)) {
                $errors[] = 'netAmount does not match sum of netTotal';
            }
            if (!self::closeTo($doc['totalDiscountAmount'] ?? null, $sumDiscount)) {
                $errors[] = 'totalDiscountAmount does not match sum of itemsDiscount';
            }
            if (!self::closeTo($doc['totalAmount'] ?? null, $sumTotal)) {
                $errors[] = 'totalAmount does not match sum of line totals';
            }
            $taxTotal = 0.0;
            if (isset($doc['taxTotals']) && is_array($doc['taxTotals'])) {
                foreach ($doc['taxTotals'] as $t) {
                    $taxTotal = self::round2($taxTotal + (float) ($t['amount'] ?? 0));
                }
            }
            if (!self::closeTo($taxTotal, $sumTax)) {
                $errors[] = 'taxTotals does not match sum of taxableItems';
            }
        }

        return ['valid' => $errors === [], 'errors' => $errors];
    }

    // --------------------------------------------------- mock ETA submission

    private static function canonicalNumber(int|float $n): string
    {
        if (is_int($n) || (floor((float) $n) === (float) $n && abs((float) $n) < 1e15)) {
            return sprintf('%.0F', (float) $n);
        }
        $formatted = sprintf('%.6F', (float) $n);
        $formatted = rtrim(rtrim($formatted, '0'), '.');
        return $formatted === '' || $formatted === '-0' ? '0' : $formatted;
    }

    /**
     * Deterministic JSON serialization (sorted keys, stable numbers) used
     * only for mock-submission hashing, so PHP and JS derive the same
     * submission id for the same document.
     */
    public static function canonicalJson(mixed $value): string
    {
        if ($value === null) {
            return 'null';
        }
        if (is_bool($value)) {
            return $value ? 'true' : 'false';
        }
        if (is_int($value) || is_float($value)) {
            return is_finite((float) $value) ? self::canonicalNumber($value) : 'null';
        }
        if (is_string($value)) {
            return (string) json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }
        if (is_array($value)) {
            if (array_is_list($value)) {
                return '[' . implode(',', array_map(static fn ($v) => self::canonicalJson($v), $value)) . ']';
            }
            $keys = array_keys($value);
            sort($keys, SORT_STRING);
            $parts = [];
            foreach ($keys as $key) {
                $parts[] = json_encode((string) $key, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)
                    . ':' . self::canonicalJson($value[$key]);
            }
            return '{' . implode(',', $parts) . '}';
        }
        return 'null';
    }

    private static function mockUuid(string $hash): string
    {
        $variant = ['8', '9', 'a', 'b'][hexdec($hash[16]) % 4];
        return substr($hash, 0, 8) . '-' . substr($hash, 8, 4) . '-4' . substr($hash, 13, 3)
            . '-' . $variant . substr($hash, 17, 3) . '-' . substr($hash, 20, 12);
    }

    /**
     * MOCK ETA submission (no network). Deterministic: the same document
     * always yields the same submissionId. Real submission requires ETA
     * portal credentials and a signing token.
     *
     * @return array<string, mixed>
     */
    public static function etaSubmitMock(array $doc): array
    {
        $hash = self::sha256Hex(self::canonicalJson($doc));
        return [
            'submissionId' => 'MOCK-' . substr($hash, 0, 16),
            'acceptedDocuments' => [
                [
                    'uuid' => self::mockUuid($hash),
                    'longId' => strtoupper(substr($hash, 0, 32)),
                    'internalId' => (string) ($doc['internalID'] ?? ''),
                ],
            ],
            'rejectedDocuments' => [],
            'mock' => true,
        ];
    }

    // ----------------------------------------------------------------- HTML

    public static function escapeHtml(mixed $value): string
    {
        return strtr((string) ($value ?? ''), [
            '&' => '&amp;',
            '<' => '&lt;',
            '>' => '&gt;',
            '"' => '&quot;',
            "'" => '&#39;',
        ]);
    }

    private static function addressText(mixed $address, string $lang): string
    {
        $addr = is_array($address) ? $address : [];
        $parts = [];
        foreach (['street', 'city', 'regionCity', 'governate', 'buildingNumber', 'postalCode', 'country'] as $field) {
            if (isset($addr[$field]) && (string) $addr[$field] !== '') {
                $parts[] = (string) $addr[$field];
            }
        }
        return implode($lang === 'ar' ? '، ' : ', ', $parts);
    }

    /** @param array<string, string> $labels */
    private static function partyBlock(string $title, array $party, string $lang, array $labels): string
    {
        $taxId = (string) ($party['vatNumber'] ?? $party['taxId'] ?? '');
        $address = self::addressText($party['address'] ?? null, $lang);
        $rows = ['<section class="party">', '<h2>' . self::escapeHtml($title) . '</h2>'];
        $rows[] = '<p class="party-name">' . self::escapeHtml($party['name'] ?? '') . '</p>';
        if ($taxId !== '') {
            $rows[] = '<p>' . self::escapeHtml($labels['taxId']) . ': <span dir="ltr">' . self::escapeHtml($taxId) . '</span></p>';
        }
        if ($address !== '') {
            $rows[] = '<p>' . self::escapeHtml($address) . '</p>';
        }
        $rows[] = '</section>';
        return implode("\n", $rows);
    }

    /**
     * Render a print-ready standalone HTML invoice (inline CSS, escaped
     * text, QR payload shown as a Base64 text box — drawing the QR symbol
     * itself needs a QR library, which this zero-dependency kit does not
     * bundle).
     *
     * $opts: ['qrBase64' => computed when omitted, 'lang' => 'ar'|'en',
     *         'dir' => 'rtl'|'ltr']
     */
    public static function renderInvoiceHtml(array $invoice, array $opts = []): string
    {
        $labelsByLang = [
            'ar' => [
                'title' => 'فاتورة ضريبية', 'invoiceNo' => 'رقم الفاتورة', 'date' => 'التاريخ',
                'seller' => 'البائع', 'buyer' => 'المشتري', 'taxId' => 'الرقم الضريبي',
                'item' => 'الصنف', 'qty' => 'الكمية', 'unitPrice' => 'سعر الوحدة',
                'discount' => 'الخصم', 'taxable' => 'الخاضع للضريبة', 'vat' => 'ضريبة القيمة المضافة',
                'lineTotal' => 'الإجمالي', 'subtotal' => 'الإجمالي قبل الضريبة',
                'totalDiscount' => 'إجمالي الخصم', 'totalVat' => 'إجمالي الضريبة',
                'grandTotal' => 'الإجمالي المستحق', 'inWords' => 'المبلغ كتابة',
                'scanQr' => 'امسح رمز QR',
                'qrNote' => 'حمولة رمز QR (نص Base64) — اربط أي مكتبة QR لرسم الرمز نفسه.',
            ],
            'en' => [
                'title' => 'Tax Invoice', 'invoiceNo' => 'Invoice No.', 'date' => 'Date',
                'seller' => 'Seller', 'buyer' => 'Buyer', 'taxId' => 'Tax ID',
                'item' => 'Item', 'qty' => 'Qty', 'unitPrice' => 'Unit Price',
                'discount' => 'Discount', 'taxable' => 'Taxable', 'vat' => 'VAT',
                'lineTotal' => 'Total', 'subtotal' => 'Subtotal',
                'totalDiscount' => 'Total Discount', 'totalVat' => 'Total VAT',
                'grandTotal' => 'Grand Total', 'inWords' => 'Amount in words',
                'scanQr' => 'Scan the QR code',
                'qrNote' => 'QR payload (Base64 text) — plug in any QR library to draw the symbol itself.',
            ],
        ];

        $lang = ($opts['lang'] ?? '') === 'en' ? 'en' : 'ar';
        $dir = (string) ($opts['dir'] ?? ($lang === 'ar' ? 'rtl' : 'ltr'));
        $labels = $labelsByLang[$lang];
        $totals = self::computeTotals($invoice);
        $parts = self::invoiceDateParts($invoice);
        $currency = (string) ($invoice['currency'] ?? 'SAR');

        $qrBase64 = !empty($opts['qrBase64']) ? (string) $opts['qrBase64'] : '';
        if ($qrBase64 === '') {
            try {
                $qrBase64 = self::buildZatcaQr($invoice);
            } catch (InvalidArgumentException) {
                $qrBase64 = '';
            }
        }

        $amountInWords = '';
        if ($lang === 'ar') {
            try {
                $amountInWords = self::tafqeet($totals['grandTotal'], $currency);
            } catch (InvalidArgumentException) {
                $amountInWords = '';
            }
        }

        $rows = [];
        foreach ($totals['lines'] as $index => $line) {
            $rows[] = '<tr>'
                . '<td>' . ($index + 1) . '</td>'
                . '<td>' . self::escapeHtml($line['name']) . '</td>'
                . '<td>' . self::formatQty($line['qty']) . '</td>'
                . '<td>' . self::formatMoney($line['unitPrice']) . '</td>'
                . '<td>' . self::formatMoney($line['discountAmount']) . '</td>'
                . '<td>' . self::formatMoney($line['taxable']) . '</td>'
                . '<td>' . self::formatMoney($line['vatAmount']) . '</td>'
                . '<td>' . self::formatMoney($line['lineTotal']) . '</td>'
                . '</tr>';
        }

        $qrBlock = '';
        if ($qrBase64 !== '') {
            $qrBlock = implode("\n", [
                '<div class="qr">',
                '<p class="qr-title">' . self::escapeHtml($labels['scanQr']) . '</p>',
                '<code dir="ltr">' . self::escapeHtml($qrBase64) . '</code>',
                '<p class="qr-note">' . self::escapeHtml($labels['qrNote']) . '</p>',
                '</div>',
            ]);
        }

        $wordsBlock = $amountInWords !== ''
            ? '<p class="words">' . self::escapeHtml($labels['inWords']) . ': ' . self::escapeHtml($amountInWords) . '</p>'
            : '';

        return implode("\n", [
            '<!DOCTYPE html>',
            '<html lang="' . $lang . '" dir="' . self::escapeHtml($dir) . '">',
            '<head>',
            '<meta charset="utf-8">',
            '<title>' . self::escapeHtml($labels['title']) . ' ' . self::escapeHtml($invoice['number'] ?? '') . '</title>',
            '<style>',
            'body{font-family:system-ui,"Segoe UI",Tahoma,Arial,sans-serif;margin:24px;color:#14202e;background:#fff}',
            '.invoice{max-width:820px;margin:0 auto;border:1px solid #d7dee8;border-radius:12px;padding:28px}',
            'h1{font-size:22px;margin:0 0 4px}',
            'h2{font-size:15px;margin:0 0 6px;color:#0b3b66}',
            '.meta{color:#4a5a6d;font-size:14px;margin:2px 0}',
            '.parties{display:flex;gap:24px;flex-wrap:wrap;margin:20px 0}',
            '.party{flex:1 1 260px;border:1px solid #e4eaf1;border-radius:8px;padding:14px}',
            '.party-name{font-weight:700;font-size:16px;margin:0 0 6px}',
            '.party p{margin:3px 0;font-size:14px}',
            'table{width:100%;border-collapse:collapse;margin:16px 0;font-size:14px}',
            'th,td{border:1px solid #d7dee8;padding:8px;text-align:start}',
            'th{background:#eef3f8}',
            '.totals{margin-inline-start:auto;width:min(360px,100%)}',
            '.totals td:last-child{text-align:end;font-variant-numeric:tabular-nums}',
            '.grand td{font-weight:800;background:#eef3f8}',
            '.words{font-size:14px;background:#f7fafc;border:1px dashed #b9c7d6;border-radius:8px;padding:10px}',
            '.qr{margin-top:20px;border:2px solid #14202e;border-radius:8px;padding:14px;text-align:center}',
            '.qr-title{font-weight:700;margin:0 0 8px}',
            '.qr code{display:block;word-break:break-all;font-size:12px;background:#f2f5f8;padding:10px;border-radius:6px}',
            '.qr-note{font-size:12px;color:#4a5a6d;margin:8px 0 0}',
            '@media print{body{margin:0}.invoice{border:none}}',
            '</style>',
            '</head>',
            '<body>',
            '<main class="invoice">',
            '<h1>' . self::escapeHtml($labels['title']) . '</h1>',
            '<p class="meta">' . self::escapeHtml($labels['invoiceNo']) . ': <span dir="ltr">' . self::escapeHtml($invoice['number'] ?? '') . '</span></p>',
            '<p class="meta">' . self::escapeHtml($labels['date']) . ': <span dir="ltr">' . self::escapeHtml($parts['date'] . ' ' . $parts['time']) . '</span></p>',
            '<div class="parties">',
            self::partyBlock($labels['seller'], $invoice['seller'] ?? [], $lang, $labels),
            self::partyBlock($labels['buyer'], $invoice['buyer'] ?? [], $lang, $labels),
            '</div>',
            '<table>',
            '<thead><tr><th>#</th><th>' . self::escapeHtml($labels['item']) . '</th><th>' . self::escapeHtml($labels['qty']) . '</th><th>' . self::escapeHtml($labels['unitPrice']) . '</th><th>' . self::escapeHtml($labels['discount']) . '</th><th>' . self::escapeHtml($labels['taxable']) . '</th><th>' . self::escapeHtml($labels['vat']) . '</th><th>' . self::escapeHtml($labels['lineTotal']) . '</th></tr></thead>',
            '<tbody>',
            implode("\n", $rows),
            '</tbody>',
            '</table>',
            '<table class="totals">',
            '<tr><td>' . self::escapeHtml($labels['subtotal']) . '</td><td>' . self::formatMoney($totals['subtotal']) . ' ' . self::escapeHtml($currency) . '</td></tr>',
            '<tr><td>' . self::escapeHtml($labels['totalDiscount']) . '</td><td>' . self::formatMoney($totals['totalDiscount']) . ' ' . self::escapeHtml($currency) . '</td></tr>',
            '<tr><td>' . self::escapeHtml($labels['totalVat']) . '</td><td>' . self::formatMoney($totals['totalVat']) . ' ' . self::escapeHtml($currency) . '</td></tr>',
            '<tr class="grand"><td>' . self::escapeHtml($labels['grandTotal']) . '</td><td>' . self::formatMoney($totals['grandTotal']) . ' ' . self::escapeHtml($currency) . '</td></tr>',
            '</table>',
            $wordsBlock,
            $qrBlock,
            '</main>',
            '</body>',
            '</html>',
            '',
        ]);
    }
}
