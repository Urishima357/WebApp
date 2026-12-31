<?php

use App\Modules\Identity\CheckPilotSession;
use App\Support\PilotHttp;
use Illuminate\Contracts\Auth\Middleware\AuthenticatesRequests;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Database\QueryException;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Bootstrap\LoadConfiguration;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Support\Facades\Log;

$base = dirname(__DIR__);
$app = Application::configure(basePath: $base)
    ->withRouting(web: $base.'/routes/web.php', api: $base.'/routes/customer_api.php', apiPrefix: 'pilot/api/customer', commands: $base.'/routes/console.php', health: '/up')
    ->withMiddleware(function (Middleware $middleware) {
        $middleware->append(PilotHttp::class);
        $middleware->prependToPriorityList(AuthenticatesRequests::class, CheckPilotSession::class);
        $middleware->redirectGuestsTo(fn () => '/pilot/api/session');
        $middleware->preventRequestForgery(originOnly: false);
    })
    ->withExceptions(function (Exceptions $exceptions) {
        $exceptions->shouldRenderJsonWhen(fn (Request $request, Throwable $error) => $request->is('pilot/api/*', 'ready') || $request->expectsJson());
        $exceptions->report(function (QueryException $e) {
            // The database engine's error string can also include personal data, even with masked bindings.
            Log::error('Kueri database gagal.', [
                'sql_state' => $e->getCode(),
                'request_id' => app()->bound('request') ? request()->attributes->get('request_id') : null,
            ]);
            return false;
        });
        $exceptions->render(function (UniqueConstraintViolationException $e, Request $request) {
            if ($request->is('pilot/api/*')) {
                return response()->json(['message' => 'Data sudah tercatat. Muat ulang sebelum melanjutkan.'], 409);
            }
        });
        $exceptions->render(fn (LockTimeoutException $e) => response()->json(['message' => 'Permintaan sebelumnya belum selesai. Muat ulang untuk memeriksa hasilnya.'], 409));
        $exceptions->respond(fn ($response, $exception, $request) => PilotHttp::headers($request, $response));
    })->create();

if (PHP_OS_FAMILY === 'Windows') {
    foreach (['CONFIG', 'PACKAGES', 'ROUTES', 'EVENTS', 'SERVICES'] as $kind) {
        $cachePath = getenv('APP_'.$kind.'_CACHE');
        if ($cachePath && preg_match('~^[a-zA-Z]:[/\\\\]~', $cachePath)) {
            $app->addAbsoluteCachePathPrefix(substr($cachePath, 0, 3));
        }
    }
}
if (getenv('GARASI_PILOT_MANAGED') === '1') {
    // Local helpers supply the full environment. Never inherit the checkout's operational .env.
    $app->useEnvironmentPath(dirname($app->getCachedConfigPath()))->loadEnvironmentFrom('managed.env');
}
foreach ([$app->bootstrapPath('cache'), ...array_map($app->storagePath(...), [
    'app/private', 'framework/cache/data', 'framework/sessions', 'framework/views', 'logs',
])] as $path) {
    if (!is_dir($path) && !@mkdir($path, 0750, true) && !is_dir($path)) {
        throw new RuntimeException('Direktori runtime Laravel tidak dapat dibuat.');
    }
}

$app->afterBootstrapping(LoadConfiguration::class, function (Application $app) {
    $config = $app['config'];
    TrustProxies::at($config->get('app.trusted_proxies', []));
    TrustProxies::withHeaders(Request::HEADER_X_FORWARDED_FOR | Request::HEADER_X_FORWARDED_PROTO | Request::HEADER_X_FORWARDED_PORT);
    if (!$app->make('config_loaded_from_cache') || in_array('config:clear', $_SERVER['argv'] ?? [], true)) {
        return;
    }
    // Laravel normally skips reading environment overrides when a config cache is present.
    // Refuse a stale target *before* the first connection, including for migrate --force.
    $driver = $config->get('database.default');
    $approved = getenv('DB_ALLOWED_DATABASE');
    if ($driver === 'mysql' && $approved !== false && $approved !== $config->get('database.connections.mysql.database')) {
        throw new RuntimeException('Target database di cache berbeda dari DB_ALLOWED_DATABASE.');
    }
    if (realpath($config->get('filesystems.disks.local.root')) !== realpath($app->storagePath('app/private'))) {
        throw new RuntimeException('Lokasi foto privat di cache berbeda dari storage aktif.');
    }
    foreach (['APP_ENV' => 'app.env', 'DB_CONNECTION' => 'database.default',
        'DB_HOST' => "database.connections.$driver.host", 'DB_PORT' => "database.connections.$driver.port",
        'DB_DATABASE' => "database.connections.$driver.database", 'DB_USERNAME' => "database.connections.$driver.username",
        'APP_URL' => 'app.url', 'SESSION_COOKIE' => 'session.cookie', 'SESSION_DRIVER' => 'session.driver',
        'CACHE_STORE' => 'cache.default'] as $key => $option) {
        $expected = getenv($key);
        if ($expected !== false && $config->has($option) && (string) $config->get($option) !== $expected) {
            throw new RuntimeException('Cache konfigurasi tidak cocok dengan lingkungan aktif. Pisahkan APP_CONFIG_CACHE atau jalankan config:clear.');
        }
    }
});

return $app;
