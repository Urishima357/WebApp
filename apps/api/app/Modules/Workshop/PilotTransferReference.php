<?php

namespace App\Modules\Workshop;

final class PilotTransferReference
{
    public static function key(?string $reference): ?string
    {
        // Banks may display spaces and letter case differently for the same reference.
        // Keep punctuation significant and use a digest to avoid database collation differences.
        $normalized = preg_replace('/[\p{Z}\s]+/u', '', $reference ?? '');

        return $normalized === null || $normalized === '' ? null : hash('sha256', mb_strtolower($normalized, 'UTF-8'));
    }
}
