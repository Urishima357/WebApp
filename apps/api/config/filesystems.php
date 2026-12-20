<?php

return [
    'disks' => [
        // Only role-checked controllers can read or write customer images.
        'local' => [
            'driver' => 'local',
            'root' => storage_path('app/private'),
            'visibility' => 'private',
            'serve' => false,
            'throw' => true,
        ],
    ],
];
