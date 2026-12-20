<?php

namespace App\Modules\Purchasing;

use Illuminate\Support\Str;

final class ReceiptDraft
{
    public static function referenceKey(string $reference): string
    {
        return hash('sha256', mb_convert_case(Str::squish($reference) ?? $reference, MB_CASE_FOLD, 'UTF-8'));
    }

    public static function lines(iterable $rows): array
    {
        $lines = [];
        foreach ($rows as $row) {
            $row = (array) $row;
            $lines[] = [
                'catalog_id' => (int) $row['catalog_id'],
                'quantity' => (int) $row['quantity'],
                'units_per_package' => (int) $row['units_per_package'],
                'package_cost' => (int) $row['package_cost'],
            ];
        }
        usort($lines, fn (array $left, array $right) => $left['catalog_id'] <=> $right['catalog_id']);

        return $lines;
    }

    public static function digest(int $supplier, string $reference, array $lines): string
    {
        return hash('sha256', json_encode([$supplier, Str::trim($reference), $lines], JSON_THROW_ON_ERROR));
    }
}
