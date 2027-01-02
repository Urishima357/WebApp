<?php

use Pdo\Mysql;

$ca = env('MYSQL_ATTR_SSL_CA');
$connection = env('DB_CONNECTION', 'mysql');
$environment = env('APP_ENV', 'production');
$deployed = !in_array($environment, ['local', 'testing'], true);
$database = env('DB_DATABASE', $deployed ? null : ($environment === 'testing' ? 'garasi_hobby_pilot_test' : 'garasi_hobby_pilot'));
$allowed = env('DB_ALLOWED_DATABASE');

if ($connection === 'mysql') {
    $matches = match ($environment) {
        'testing' => $database === 'garasi_hobby_pilot_test',
        'local' => $database === 'garasi_hobby_pilot',
        default => $database === $allowed && is_string($database)
            && preg_match('/^[a-zA-Z0-9_-]{1,64}$/D', $database)
            && !preg_match('/(^|[_-])(test|testing)([_-]|$)/i', $database)
            && !in_array(strtolower($database), ['mysql', 'information_schema', 'performance_schema', 'sys', 'garasi_hobby_showroom', 'garasi_hobby_servis'], true),
    };
    if (!$matches) {
        throw new RuntimeException('Target database tidak diizinkan untuk lingkungan ini. Periksa DB_DATABASE dan DB_ALLOWED_DATABASE.');
    }
    if ($deployed) {
        if (!is_string($ca) || !is_file($ca) || !is_readable($ca)) {
            throw new RuntimeException('Koneksi MySQL deployment memerlukan berkas CA yang dapat dibaca.');
        }
        foreach (['DB_HOST', 'DB_USERNAME', 'DB_PASSWORD'] as $key) {
            if (!is_string(env($key)) || trim(env($key)) === '') {
                throw new RuntimeException("$key harus diatur eksplisit untuk deployment.");
            }
        }
        if (!filter_var(env('DB_PORT'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 65535]])) {
            throw new RuntimeException('DB_PORT wajib berupa port MySQL deployment yang valid.');
        }
    }
} elseif ($connection !== 'sqlite' || $environment !== 'testing') {
    throw new RuntimeException('Aplikasi memerlukan MySQL. SQLite hanya diizinkan di lingkungan testing.');
}

return [
    'default' => $connection,
    'connections' => [
        'mysql' => [
            'driver' => 'mysql',
            'host' => env('DB_HOST', '127.0.0.1'),
            'port' => env('DB_PORT', 3307),
            'database' => $database,
            'username' => env('DB_USERNAME', 'gh_pilot_app'),
            'password' => env('DB_PASSWORD', ''),
            'charset' => 'utf8mb4',
            'collation' => env('DB_COLLATION', 'utf8mb4_0900_ai_ci'),
            'strict' => true,
            'engine' => 'InnoDB',
            'mask_bindings_in_exception_messages' => true,
            'options' => $ca ? [
                PHP_VERSION_ID >= 80400 ? Mysql::ATTR_SSL_CA : PDO::MYSQL_ATTR_SSL_CA => $ca,
                PHP_VERSION_ID >= 80400 ? Mysql::ATTR_SSL_VERIFY_SERVER_CERT : PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT => true,
            ] : [],
        ],
        'sqlite' => [
            'driver' => 'sqlite',
            'database' => env('DB_DATABASE', ':memory:'),
            'foreign_key_constraints' => true,
            'mask_bindings_in_exception_messages' => true,
        ],
    ],
];
