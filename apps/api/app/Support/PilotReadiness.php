<?php

namespace App\Support;

use Illuminate\Contracts\Cache\LockProvider;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Throwable;

final class PilotReadiness
{
    public function __invoke(): JsonResponse
    {
        $stage = 'runtime';
        try {
            $ok = $this->ready($stage);
        } catch (Throwable $error) {
            $ok = false;
        }
        if (!$ok) {
            // Only log the failed step and exception type, never SQL, paths, secrets or input.
            try {
                Log::warning('Pemeriksaan kesiapan gagal.', ['stage' => $stage, 'type' => isset($error) ? $error::class : 'check']);
            } catch (Throwable) {
                // The probe must still return 503 when the log volume is unavailable.
            }
        }
        return response()->json(['status' => $ok ? 'ready' : 'unavailable'], $ok ? 200 : 503)
            ->header('Cache-Control', 'private, no-store');
    }

    private function ready(string &$stage): bool
    {
        $files = glob(database_path('migrations/*.php'));
        if (!$files || !config('app.key') || !extension_loaded('fileinfo') || !extension_loaded('gd')
            || !function_exists('imagejpeg') || !function_exists('imagecreatefrompng') || !function_exists('imagecreatefromwebp')) {
            return false;
        }
        $stage = 'database';
        if (!PilotDeployment::databaseReady()) {
            return false;
        }
        if (!app()->environment('local', 'testing')) {
            $stage = 'https';
            if (!PilotDeployment::originValid((string) config('app.url')) || !config('session.secure')) {
                return false;
            }
            // CLI and FPM often use different php.ini files. Probe the web worker itself.
            $stage = 'php-web';
            if (PHP_SAPI !== 'cli' && !PilotDeployment::webSettingsReady()) {
                return false;
            }
        }
        $stage = 'schema';
        $installed = DB::table('migrations')->pluck('migration')->all();
        $required = array_map(fn ($file) => basename($file, '.php'), $files);
        if (array_diff($required, $installed) || array_diff($installed, $required)
            || array_diff(array_keys(PilotDeployment::policy()), Schema::getTableListing(null, false))
            || !Schema::hasColumns('users', ['username', 'is_active', 'session_version', 'archived_at'])
            || !Schema::hasIndex('users', ['username'], 'unique')
            || !Schema::hasColumns('expenses', ['request_id', 'created_by', 'paid_on', 'category', 'description', 'amount', 'reference', 'created_at', 'voided_at', 'voided_by', 'void_reason'])
            || !Schema::hasIndex('expenses', ['request_id'], 'unique')
            || !Schema::hasColumns('work_orders', ['revision', 'requires_revision', 'estimate_adjustment_required'])
            || !Schema::hasColumns('stock_movements', ['reverses_movement_id', 'reason'])
            || !Schema::hasColumns('receipts', ['number', 'revision', 'active_reference_key', 'request_digest', 'cancelled_at'])
            || !Schema::hasColumn('receipt_lines', 'active')
            || !Schema::hasColumn('customers', 'phone_key') || !Schema::hasColumn('vehicles', 'plate_key')
            || !Schema::hasColumns('showroom_units', ['inventory_code', 'revision', 'photo_right_path', 'photo_left_path'])
            || DB::table('catalog_write_locks')->whereIn('scope', ['vehicles', 'customers', 'owner_bootstrap'])->count() !== 3) {
            return false;
        }
        $stage = 'storage';
        $driver = config('session.driver');
        if (!in_array($driver, ['file', 'redis', 'database'], true)
            || ($driver === 'file' && !is_writable(config('session.files')))
            || ($driver === 'database' && !Schema::hasTable(config('session.table')))
            || !is_writable(Storage::disk('local')->path(''))
            || !Cache::getStore() instanceof LockProvider
            || (config('cache.default') === 'array' && !app()->environment('testing'))) {
            return false;
        }
        // Exercise the configured stores without creating a browser session or storing user data.
        $stage = 'session-lock';
        $probe = bin2hex(random_bytes(20));
        $payload = app('encrypter')->encryptString($probe);
        $handler = app('session')->driver()->getHandler();
        $lock = Cache::lock('readiness:'.$probe, 5);
        if (!$lock->get()) {
            return false;
        }
        try {
            if (!$handler->write($probe, $payload)) {
                return false;
            }
            try {
                return app('encrypter')->decryptString($handler->read($probe)) === $probe;
            } finally {
                $handler->destroy($probe);
            }
        } finally {
            $lock->release();
        }
    }
}
