<?php

return [
    'default' => env('CACHE_STORE', 'file'),
    'prefix' => env('CACHE_PREFIX', 'gh_'.env('APP_ENV', 'production').'_'),
];
