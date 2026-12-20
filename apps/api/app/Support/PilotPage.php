<?php

namespace App\Support;

use Illuminate\Database\Query\Builder;

final class PilotPage
{
    /** The query already contains the user's visibility rules, filters and a stable order. */
    public static function get(Builder $query, array $columns, int $page, int $perPage): array
    {
        $page = max(1, min(2147483647, $page));
        $perPage = max(1, min(100, $perPage));
        $total = $query->getCountForPagination();
        return [
            'data' => (clone $query)->forPage($page, $perPage)->get($columns)->all(),
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'last_page' => max(1, (int) ceil($total / $perPage)),
        ];
    }
}
