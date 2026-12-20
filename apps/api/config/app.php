<?php

$proxies = array_filter(array_map('trim', explode(',', (string) env('TRUSTED_PROXIES', ''))), 'strlen');
foreach ($proxies as $entry) {
    [$address, $prefix] = array_pad(explode('/', $entry, 2), 2, null);
    $max = str_contains($address, ':') ? 128 : 32;
    if (!filter_var($address, FILTER_VALIDATE_IP)
        || ($prefix !== null && (!preg_match('/^[1-9][0-9]{0,2}$/D', $prefix) || (int) $prefix > $max))) {
        throw new RuntimeException('TRUSTED_PROXIES hanya menerima IP atau CIDR tertentu tanpa wildcard.');
    }
}

return [
    'name' => 'Garasi Hobby',
    'env' => env('APP_ENV', 'production'),
    'debug' => in_array(env('APP_ENV'), ['local', 'testing'], true) && env('APP_DEBUG', false),
    'trusted_proxies' => array_values($proxies),
    'url' => env('APP_URL', 'http://127.0.0.1:8000'),
    'timezone' => env('APP_TIMEZONE', 'Asia/Jakarta'),
    'locale' => env('APP_LOCALE', 'id'),
    'fallback_locale' => 'en',
    'cipher' => 'AES-256-CBC',
    'key' => env('APP_KEY'),
];
