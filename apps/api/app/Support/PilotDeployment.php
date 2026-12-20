<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Throwable;

final class PilotDeployment
{
    public static function policy(): array
    {
        $policy = json_decode(file_get_contents(database_path('runtime-grants.json')), true, flags: JSON_THROW_ON_ERROR);
        if (($policy['migrations'] ?? null) !== ['SELECT']) {
            throw new \RuntimeException('Kebijakan hak aplikasi tidak lengkap.');
        }
        return $policy;
    }

    /** The supported runtime has explicit table grants, not inherited or schema-wide permissions. */
    public static function grantsMatch(string $database, iterable $grants): bool
    {
        $expected = self::policy();
        $actual = [];
        foreach ($grants as $row) {
            $grant = array_values((array) $row)[0] ?? '';
            if (!preg_match('/^GRANT (.+?) ON (.+?) TO `(?:[^`]|``)+`@`(?:[^`]|``)+`$/D', $grant, $parts)) {
                return false;
            }
            if ($parts[1] === 'USAGE' && $parts[2] === '*.*') {
                continue;
            }
            if (!preg_match('/^`'.preg_quote($database, '/').'`\.`([a-z0-9_]+)`$/D', $parts[2], $scope)) {
                return false;
            }
            $table = $scope[1];
            $rights = explode(', ', $parts[1]);
            if (!isset($expected[$table]) || array_diff($rights, $expected[$table])) {
                return false;
            }
            $actual[$table] = array_merge($actual[$table] ?? [], $rights);
        }
        foreach ($expected as $table => $rights) {
            if (array_diff($rights, $actual[$table] ?? [])) {
                return false;
            }
        }
        return true;
    }

    public static function databaseReady(): bool
    {
        if (DB::getDriverName() !== 'mysql') {
            return app()->environment('testing') && DB::getDriverName() === 'sqlite';
        }
        $state = DB::selectOne('SELECT DATABASE() AS db, @@GLOBAL.read_only AS ro, @@GLOBAL.super_read_only AS sro,
            @@SESSION.transaction_read_only AS tx_ro, @@GLOBAL.require_secure_transport AS secure, CURRENT_ROLE() AS roles');
        $tls = DB::selectOne("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
        return $state->db === config('database.connections.mysql.database') && !$state->ro && !$state->sro && !$state->tx_ro
            && $state->secure && !empty($tls->Value) && $state->roles === 'NONE'
            && self::grantsMatch($state->db, DB::select('SHOW GRANTS'));
    }

    public static function originValid(string $url): bool
    {
        $parts = parse_url($url);
        return is_array($parts) && ($parts['scheme'] ?? '') === 'https' && !empty($parts['host'])
            && !array_intersect(['user', 'pass', 'query', 'fragment'], array_keys($parts))
            && in_array($parts['path'] ?? '', ['', '/'], true) && ($parts['port'] ?? 443) > 0
            && filter_var($url, FILTER_VALIDATE_URL) !== false;
    }

    public static function webSettingsReady(): bool
    {
        // Laravel sets display_errors to the string 'Off', which PHP casts to true.
        foreach (['display_errors', 'display_startup_errors', 'expose_php'] as $key) {
            if (filter_var(ini_get($key), FILTER_VALIDATE_BOOL, FILTER_NULL_ON_FAILURE) !== false) {
                return false;
            }
        }
        return self::uploadsReady();
    }

    public static function uploadsReady(): bool
    {
        $memory = ini_parse_quantity(ini_get('memory_limit'));
        $post = ini_parse_quantity(ini_get('post_max_size'));
        return (bool) ini_get('file_uploads') && (int) ini_get('max_file_uploads') >= 3
            && ini_parse_quantity(ini_get('upload_max_filesize')) >= 5 * 1024 * 1024
            && ($post === 0 || $post >= 20 * 1024 * 1024) && ($memory === -1 || $memory >= 256 * 1024 * 1024)
            && is_writable(ini_get('upload_tmp_dir') ?: sys_get_temp_dir());
    }

    private static function transactionSchemaReady(): bool
    {
        $tables = array_keys(self::policy());
        $schema = DB::getDatabaseName();
        if (DB::table('information_schema.TABLES')->where('TABLE_SCHEMA', $schema)->whereIn('TABLE_NAME', $tables)
            ->where('ENGINE', 'InnoDB')->count() !== count($tables)) {
            return false;
        }
        foreach (['catalog' => 'average_cost', 'stock_movements' => 'unit_cost'] as $table => $column) {
            if (!DB::table('information_schema.COLUMNS')->where('TABLE_SCHEMA', $schema)->where('TABLE_NAME', $table)
                ->where('COLUMN_NAME', $column)->where('DATA_TYPE', 'decimal')->where('NUMERIC_PRECISION', 20)
                ->where('NUMERIC_SCALE', 4)->exists()) {
                return false;
            }
        }
        $keys = DB::table('information_schema.STATISTICS')->where('TABLE_SCHEMA', $schema)->where('NON_UNIQUE', 0)
            ->selectRaw("CONCAT(TABLE_NAME, ':', GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX)) AS key_shape")
            ->groupBy('TABLE_NAME', 'INDEX_NAME')->havingRaw('COUNT(SUB_PART) = 0 AND COUNT(COLUMN_NAME) = COUNT(*)')
            ->pluck('key_shape')->all();
        return !array_diff([
            'users:username', 'receipts:request_id', 'receipts:number', 'receipts:supplier_id,active_reference_key',
            'receipt_lines:receipt_id,catalog_id', 'work_orders:request_id', 'work_orders:number',
            'work_commands:work_order_id,action,command_key', 'work_transfer_references:reference_key',
            'invoices:work_order_id', 'invoices:number', 'stock_movements:movement_key', 'expenses:request_id',
            'showroom_units:inventory_code', 'showroom_units:request_actor_id,request_id',
        ], $keys);
    }

    private static function stockReconciled(): bool
    {
        $movements = DB::table('stock_movements')->selectRaw('catalog_id, SUM(quantity) AS net')->groupBy('catalog_id');
        return !DB::table('catalog AS c')->leftJoinSub($movements, 's', 's.catalog_id', '=', 'c.id')
            ->where('c.kind', 'part')->whereRaw('c.balance <> COALESCE(s.net, 0) OR c.balance < 0')->exists();
    }

    /** Run on demand, not on the periodic HTTP probe. Never print customer data or paths. */
    private static function mediaPresent(): bool
    {
        $disk = Storage::disk('local');
        foreach (['work_photos' => ['path'], 'showroom_units' => ['photo_path', 'photo_right_path', 'photo_left_path']] as $table => $columns) {
            foreach (DB::table($table)->select(['id', ...$columns])->lazyById(200) as $row) {
                foreach ($columns as $column) {
                    $path = $row->$column;
                    if ($path === null && $table === 'showroom_units') {
                        continue;
                    }
                    if (!is_string($path) || !preg_match('~^pilot/(?:wo/[1-9][0-9]*/|showroom/)[a-zA-Z0-9_-]{1,128}\.(?:jpg|jpeg|png|webp)$~D', $path)
                        || !$disk->exists($path) || $disk->size($path) === 0) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    public static function checks(): iterable
    {
        $checks = [
            'APP_ENV=production, debug mati, origin HTTPS tanpa path' => fn () => app()->environment('production')
                && !config('app.debug') && self::originValid((string) config('app.url')),
            'Cache konfigurasi dan route rilis aktif' => fn () => app()->configurationIsCached() && app()->routesAreCached(),
            'Cookie sesi Secure, HttpOnly, terenkripsi dan hanya untuk host ini' => fn () => config('session.secure')
                && config('session.http_only') && config('session.encrypt') && config('session.block')
                && !config('session.domain') && config('session.path') === '/' && in_array(config('session.same_site'), ['strict', 'lax'], true),
            'MySQL 8.4+, TLS wajib, hak per tabel dan server bisa ditulis' => fn () => self::databaseReady()
                && version_compare(DB::selectOne('SELECT VERSION() AS version')->version, '8.4.0', '>='),
            'Skema, lock, enkripsi, media dan penyimpanan sesi' => fn () => (new PilotReadiness())()->isSuccessful(),
            'InnoDB, presisi modal dan indeks unik transaksi' => self::transactionSchemaReady(...),
            'Saldo suku cadang sesuai riwayat mutasi' => self::stockReconciled(...),
            'Akun Owner aktif' => fn () => DB::table('users')->where('role', 'owner')->where('is_active', true)->exists(),
            'Semua referensi foto privat tersedia dan tidak kosong' => fn () => self::mediaPresent(),
        ];
        foreach ($checks as $label => $check) {
            try {
                $ok = $check();
            } catch (Throwable) {
                $ok = false;
            }
            yield $label => $ok;
        }
    }
}
