<?php

// Merge with the framework defaults. A fresh API schema has no sessions table.
return [
    'driver' => env('SESSION_DRIVER', 'file'),
    'cookie' => env('SESSION_COOKIE', 'gh_pilot_session'),
    'lifetime' => max(1, (int) env('SESSION_LIFETIME', 30)),
    'secure' => !in_array(env('APP_ENV', 'production'), ['local', 'testing'], true) || env('SESSION_SECURE_COOKIE', false),
    'http_only' => true,
    'same_site' => 'lax',
    'encrypt' => true,
    // Serialize requests sharing one session, so an in-flight save cannot undo logout.
    'block' => true,
    'block_lock_seconds' => 120,
    'block_wait_seconds' => 15,
];
