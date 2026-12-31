<?php

namespace App\Modules\Customer;

use App\Support\PilotPage;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use League\Flysystem\UnableToReadFile;

/**
 * Katalog showroom publik untuk aplikasi pelanggan.
 *
 * Hanya unit nyata (demo_key NULL) berstatus available yang boleh tampil.
 * Data internal (path foto, revision, request hash, audit, actor) tidak pernah dikirim.
 */
class PilotShowroomCatalog
{
    private const PHOTO_COLUMNS = [
        'front' => 'photo_path',
        'right' => 'photo_right_path',
        'left' => 'photo_left_path',
    ];
    public function index(Request $request): JsonResponse
    {
        $filters = $request->validate([
            'q' => ['nullable', 'string', 'max:100'],
            'brand' => ['nullable', 'string', 'max:60'],
            'sort' => ['nullable', 'in:recent,low,high'],
            'page' => ['sometimes', 'required', 'integer', 'min:1', 'max:1000000'],
            'per_page' => ['sometimes', 'required', 'integer', 'min:1', 'max:50'],
        ], [
            'sort.in' => 'Urutan katalog tidak valid.',
            'page.integer' => 'Halaman katalog tidak valid.',
            'per_page.integer' => 'Jumlah unit per halaman tidak valid.',
            'per_page.max' => 'Jumlah unit per halaman maksimal 50.',
        ]);

        $query = $this->availableQuery();
        if (isset($filters['brand'])) {
            $query->where('brand', $filters['brand']);
        }
        foreach (preg_split('/\s+/u', trim($filters['q'] ?? ''), -1, PREG_SPLIT_NO_EMPTY) ?: [] as $term) {
            $literal = '%'.strtr(mb_strtolower($term), ['!' => '!!', '_' => '!_', '%' => '!%']).'%';
            $query->where(function ($matches) use ($term, $literal) {
                foreach (['inventory_code', 'brand', 'model', 'color'] as $column) {
                    $matches->orWhereRaw("LOWER($column) LIKE ? ESCAPE '!'", [$literal]);
                }
                if (ctype_digit($term) && strlen($term) <= 10) {
                    $matches->orWhere('year', (int) $term)->orWhere('price', (int) $term);
                }
            });
        }

        $sort = $filters['sort'] ?? 'recent';
        if ($sort !== 'recent') {
            $query->orderBy('price', $sort === 'low' ? 'asc' : 'desc');
        }
        $query->orderByDesc('id');

        $page = PilotPage::get(
            $query,
            [
                'id', 'inventory_code', 'brand', 'model', 'year', 'color', 'odometer', 'price',
                'photo_path', 'photo_right_path', 'photo_left_path',
            ],
            (int) ($filters['page'] ?? 1),
            (int) ($filters['per_page'] ?? 20),
        );
        $page['data'] = array_map($this->present(...), $page['data']);
        $page['brands'] = $this->availableQuery()
            ->distinct()
            ->orderBy('brand')
            ->limit(100)
            ->pluck('brand')
            ->all();

        return response()->json($page);
    }

    public function show(int $unit): JsonResponse
    {
        return response()->json(['unit' => $this->detail($this->findAvailable($unit, [
            'id', 'inventory_code', 'brand', 'model', 'year', 'color', 'odometer', 'price',
            'condition_notes', 'photo_path', 'photo_right_path', 'photo_left_path',
        ]))]);
    }

    public function photo(int $unit, ?string $side = null)
    {
        $side = $side ?? 'front';
        abort_unless(isset(self::PHOTO_COLUMNS[$side]), 404, 'Foto belum tersedia.');
        $row = $this->findAvailable($unit, [self::PHOTO_COLUMNS[$side]]);
        $path = $row->{self::PHOTO_COLUMNS[$side]};
        abort_unless($path, 404, 'Foto belum tersedia.');

        try {
            $stream = Storage::disk('local')->readStream($path);
        } catch (UnableToReadFile) {
            abort(404, 'Foto belum tersedia.');
        }
        abort_unless(is_resource($stream), 404, 'Foto belum tersedia.');

        $prefix = fread($stream, 12);
        $type = match (true) {
            $prefix === false => null,
            str_starts_with($prefix, "\xff\xd8\xff") => 'image/jpeg',
            str_starts_with($prefix, "\x89PNG\r\n\x1a\n") => 'image/png',
            str_starts_with($prefix, 'RIFF') && substr($prefix, 8, 4) === 'WEBP' => 'image/webp',
            default => null,
        };
        if ($type === null) {
            fclose($stream);
            abort(404, 'Foto belum tersedia.');
        }

        return response()->stream(static function () use ($stream, $prefix) {
            try {
                echo $prefix;
                fpassthru($stream);
            } finally {
                fclose($stream);
            }
        }, 200, [
            'Content-Type' => $type,
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private function availableQuery(): Builder
    {
        return DB::table('showroom_units')
            ->whereNull('demo_key')
            ->where('status', 'available');
    }

    private function findAvailable(int $unit, array $columns): object
    {
        $row = $this->availableQuery()->where('id', $unit)->first($columns);
        abort_if(!$row, 404, 'Unit tidak ditemukan.');

        return $row;
    }

    private function detail(object $unit): array
    {
        return $this->present($unit) + [
            'condition_notes' => $unit->condition_notes,
        ];
    }

    private function present(object $unit): array
    {
        return [
            'id' => (int) $unit->id,
            'inventory_code' => $unit->inventory_code,
            'brand' => $unit->brand,
            'model' => $unit->model,
            'year' => (int) $unit->year,
            'color' => $unit->color,
            'odometer' => (int) $unit->odometer,
            'price' => (int) $unit->price,
            'has_photo' => $unit->photo_path !== null,
            'has_photo_right' => $unit->photo_right_path !== null,
            'has_photo_left' => $unit->photo_left_path !== null,
        ];
    }
}
