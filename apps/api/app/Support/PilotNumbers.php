<?php

namespace App\Support;

use DateTimeImmutable;
use DateTimeInterface;
use DateTimeZone;
use Illuminate\Support\Facades\DB;

class PilotNumbers
{
    /** Allocate inside the transaction that saves the numbered document. */
    public static function next(string $type, ?DateTimeInterface $at = null): string
    {
        $date = $at === null ? now('Asia/Jakarta') : DateTimeImmutable::createFromInterface($at)
            ->setTimezone(new DateTimeZone('Asia/Jakarta'));
        $key = $type.'-'.$date->format('ym');
        DB::table('document_counters')->insertOrIgnore(['key' => $key, 'sequence' => 0]);
        $row = DB::table('document_counters')->where('key', $key)->lockForUpdate()->first();
        abort_if($row->sequence >= 9999, 409, 'Nomor dokumen jenis ini untuk bulan ini sudah habis. Hubungi Owner.');

        $sequence = (int) $row->sequence + 1;
        DB::table('document_counters')->where('key', $key)->update(['sequence' => $sequence]);
        return sprintf('%s-%04d', $key, $sequence);
    }
}
