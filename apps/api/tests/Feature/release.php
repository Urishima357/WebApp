<?php

// php tests/Feature/release.php: isolated regression checks, no application .env, MySQL or HTTP server.
use App\Models\User;
use App\Modules\Identity\OwnerRecovery;
use App\Support\PilotDeployment;
use App\Support\PilotNumbers;
use App\Support\PilotReadiness;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Symfony\Component\HttpKernel\Exception\HttpException;

if (PHP_SAPI !== 'cli' || !extension_loaded('pdo_sqlite')) {
    throw new RuntimeException('Uji ini hanya tersedia pada PHP CLI dengan pdo_sqlite.');
}
$root = dirname(__DIR__, 2);
$dir = sys_get_temp_dir().DIRECTORY_SEPARATOR.'gaby-regression-'.bin2hex(random_bytes(12));
if (!mkdir($dir, 0700)) {
    throw new RuntimeException('Tidak dapat membuat ruang uji privat.');
}
$dir = realpath($dir);
$settings = [
    'APP_ENV' => 'testing', 'APP_KEY' => 'base64:'.base64_encode(random_bytes(32)), 'APP_DEBUG' => 'false',
    'APP_TIMEZONE' => 'Asia/Jakarta', 'APP_URL' => 'http://127.0.0.1', 'GARASI_PILOT_MANAGED' => '1',
    'DB_CONNECTION' => 'sqlite', 'DB_DATABASE' => ':memory:', 'LARAVEL_STORAGE_PATH' => $dir.'/storage',
    'CACHE_STORE' => 'file', 'SESSION_DRIVER' => 'file', 'LOG_CHANNEL' => 'null',
    'BCRYPT_ROUNDS' => '5', 'TRUSTED_PROXIES' => '', 'MYSQL_ATTR_SSL_CA' => '',
    'VIEW_COMPILED_PATH' => $dir.'/storage/framework/views',
];
foreach (['CONFIG', 'EVENTS', 'ROUTES', 'SERVICES', 'PACKAGES'] as $name) {
    $settings['APP_'.$name.'_CACHE'] = $dir.'/'.strtolower($name).'.php';
}
foreach ($settings as $key => $value) {
    $_SERVER[$key] = $_ENV[$key] = $value;
    putenv($key.'='.$value);
}
function verifyRelease(bool $ok, string $message): void
{
    if (!$ok) {
        throw new RuntimeException($message);
    }
}
try {
    require $root.'/vendor/autoload.php';
    $app = require $root.'/bootstrap/app.php';
    $kernel = $app->make(Kernel::class);
    $kernel->bootstrap();
    verifyRelease($app->environment('testing') && !$app->configurationIsCached()
        && config('database.default') === 'sqlite' && config('database.connections.sqlite.database') === ':memory:'
        && realpath(storage_path()) === realpath($dir.'/storage'), 'Target uji tidak terisolasi.');
    $ready = new PilotReadiness();
    verifyRelease($ready()->getStatusCode() === 503, 'Schema kosong tidak boleh siap.');
    verifyRelease($kernel->call('migrate', ['--force' => true]) === 0, 'Migrasi gagal.');
    verifyRelease($ready()->getStatusCode() === 200, 'Runtime belum siap setelah migrasi.');
    verifyRelease($kernel->call('migrate', ['--force' => true]) === 0, 'Migrasi ulang gagal.');
    echo "PASS probe sebelum dan sesudah migrasi, migrasi berulang.\n";

    $grants = [];
    foreach (PilotDeployment::policy() as $table => $rights) {
        $grants[$table] = ['GRANT '.implode(', ', $rights)." ON `live`.`$table` TO `app`@`%`"];
    }
    verifyRelease(PilotDeployment::grantsMatch('live', $grants), 'Hak aplikasi yang benar ditolak.');
    verifyRelease(!PilotDeployment::grantsMatch('other', $grants), 'Hak pada schema lain diterima.');
    verifyRelease(!PilotDeployment::grantsMatch('live', array_slice($grants, 1)), 'Izin migrasi yang hilang diterima.');
    foreach (['GRANT SELECT ON `live`.* TO `app`@`%`', 'GRANT UPDATE ON `live`.`audit_events` TO `app`@`%`',
        'GRANT SELECT ON `live`.`users` TO `app`@`%` WITH GRANT OPTION', 'GRANT ALL PRIVILEGES ON *.* TO `app`@`%`'] as $extra) {
        verifyRelease(!PilotDeployment::grantsMatch('live', [...$grants, [$extra]]), 'Izin terlalu luas diterima.');
    }
    foreach (['http://localhost', 'https://u:p@host.test', 'https://host.test/app', 'https://host.test/?x', 'https://host.test/#x'] as $url) {
        verifyRelease(!PilotDeployment::originValid($url), 'Origin tidak valid diterima.');
    }
    verifyRelease(PilotDeployment::originValid('https://host.test:8443/'), 'Origin HTTPS ditolak.');
    DB::table('catalog_write_locks')->where('scope', 'customers')->delete();
    verifyRelease($ready()->getStatusCode() === 503, 'Baris lock yang hilang tidak terdeteksi.');
    DB::table('catalog_write_locks')->insert(['scope' => 'customers']);
    DB::table('migrations')->insert(['migration' => 'unrecognized', 'batch' => 2]);
    verifyRelease($ready()->getStatusCode() === 503, 'Versi skema yang lebih baru tidak terdeteksi.');
    DB::table('migrations')->where('migration', 'unrecognized')->delete();
    verifyRelease($ready()->getStatusCode() === 200, 'Probe belum pulih.');
    verifyRelease($kernel->call('pilot:preflight') !== 0, 'Environment testing tidak boleh lolos preflight production.');
    echo "PASS origin HTTPS, hak per tabel, lock, versi skema, dan penolakan preflight nonproduction.\n";

    $before = new DateTimeImmutable('2026-12-31 16:59:59 UTC');
    $after = $before->modify('+1 second');
    DB::transaction(function () use ($before, $after) {
        verifyRelease(PilotNumbers::next('SRV', $before) === 'SRV-2612-0001', 'Bulan WIB salah.');
        verifyRelease(PilotNumbers::next('SRV', $after) === 'SRV-2701-0001', 'Nomor bulanan tidak dimulai kembali.');
        DB::table('document_counters')->where('key', 'SRV-2701')->update(['sequence' => 9998]);
        verifyRelease(PilotNumbers::next('SRV', $after) === 'SRV-2701-9999', 'Nomor akhir salah.');
        try {
            PilotNumbers::next('SRV', $after);
            throw new RuntimeException('Batas empat digit dilewati.');
        } catch (HttpException $error) {
            verifyRelease($error->getStatusCode() === 409, 'Status batas nomor salah.');
        }
        verifyRelease((int) DB::table('document_counters')->where('key', 'SRV-2701')->value('sequence') === 9999,
            'Counter berubah setelah nomor ditolak.');
    });
    echo "PASS pergantian tahun WIB dan batas nomor 9999.\n";

    $password = bin2hex(random_bytes(16));
    $replacement = bin2hex(random_bytes(16));
    foreach (['owner', 'gudang'] as $role) {
        User::create(['name' => 'Uji', 'username' => $role, 'role' => $role, 'password' => Hash::make($password)]);
    }
    foreach (['owner', 'bengkel', 'gudang'] as $role) {
        verifyRelease($kernel->call('pilot:account', ['username' => 'tambahan', 'role' => $role, 'name' => 'Tambahan']) === 1,
            'Terminal tidak boleh menambah akun pada instalasi berisi pengguna.');
    }
    verifyRelease(User::count() === 2 && User::whereNotNull('email')->doesntExist(), 'Akun baru tidak memerlukan email.');
    verifyRelease(!OwnerRecovery::reset('gudang', $replacement), 'Pemulihan Owner menerima staf.');
    verifyRelease(!OwnerRecovery::reset('owner', $password), 'Kata sandi lama diterima.');
    verifyRelease(OwnerRecovery::reset('OWNER', $replacement), 'Pemulihan Owner gagal.');
    $owner = User::where('role', 'owner')->firstOrFail();
    verifyRelease(Hash::check($replacement, $owner->password) && $owner->session_version === 1, 'Sesi tidak dicabut.');
    $events = DB::table('audit_events')->where('action', 'owner.recover')->get();
    verifyRelease($events->count() === 1 && !str_contains($events->toJson(), $replacement), 'Histori pemulihan tidak sesuai.');
    echo "PASS pemulihan Owner, pencabutan versi sesi dan audit.\n";
} finally {
    foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST) as $path) {
        if ($path->isDir() && !$path->isLink()) {
            rmdir($path->getPathname());
        } else {
            unlink($path->getPathname());
        }
    }
    rmdir($dir);
}
