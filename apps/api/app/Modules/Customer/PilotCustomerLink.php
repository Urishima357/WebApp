<?php

namespace App\Modules\Customer;

use Illuminate\Support\Facades\DB;
use RuntimeException;

class PilotCustomerLink
{
    /**
     * Pastikan akun pelanggan tertaut ke satu baris `customers` (master internal).
     * Aman terhadap duplikat phone_key: hanya menaut otomatis jika kandidat tunggal.
     */
    public static function ensureCustomerId(int $accountId): int
    {
        return DB::transaction(function () use ($accountId) {
            $account = DB::table('customer_accounts')->where('id', $accountId)->lockForUpdate()->first();
            if (!$account) {
                throw new RuntimeException('Akun pelanggan tidak ditemukan.');
            }
            if ($account->customer_id !== null && DB::table('customers')->where('id', $account->customer_id)->exists()) {
                return (int) $account->customer_id;
            }

            // Serialize check + insert dengan alur katalog staf.
            DB::table('catalog_write_locks')->where('scope', 'customers')->update(['scope' => 'customers']);

            $rows = DB::table('customers')
                ->where('phone_key', $account->phone_key)
                ->get(['id', 'name']);
            $match = self::pick($rows->all(), (string) $account->name);

            if ($match === null) {
                $customerId = (int) DB::table('customers')->insertGetId([
                    'name' => $account->name,
                    'phone' => $account->phone,
                    'phone_key' => $account->phone_key,
                ]);
            } else {
                $customerId = (int) $match->id;
            }

            DB::table('customer_accounts')->where('id', $accountId)->update([
                'customer_id' => $customerId,
                'updated_at' => now(),
            ]);

            return $customerId;
        }, 3);
    }

    /**
     * Cocokkan 1 baris; kalau banyak (nomor dipakai bersama), coba cocokkan nama.
     * Kalau tetap ambigu, kembalikan null supaya dibuat record baru (tidak menimpa data lama).
     */
    private static function pick(array $rows, string $accountName): ?object
    {
        if (count($rows) === 1) {
            return $rows[0];
        }
        if (count($rows) < 2) {
            return null;
        }
        $name = self::normalizeName($accountName);
        $byName = array_values(array_filter($rows, fn ($row) => self::normalizeName((string) $row->name) === $name));

        return count($byName) === 1 ? $byName[0] : null;
    }

    private static function normalizeName(string $name): string
    {
        return mb_strtolower(trim(preg_replace('/\s+/u', ' ', $name)));
    }
}
