<?php

namespace App\Modules\Showroom;

use App\Modules\Audit\PilotAudit;
use App\Modules\Media\PilotImage;
use App\Support\PilotPage;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use League\Flysystem\UnableToReadFile;
use RuntimeException;
use Throwable;

class PilotShowroom
{
    private const STATUSES = ['draft', 'available', 'reserved', 'sold', 'archived'];
    private const EDITABLE_STATUSES = ['draft', 'available', 'archived'];
    // Manual owner notes: available can be reserved or sold; reserved can be released or sold.
    private const STATUS_TRANSITIONS = [
        'available' => ['reserved', 'sold'],
        'reserved' => ['available', 'sold'],
    ];
    private const STATUS_ACTIONS = ['reserved' => 'reserve', 'available' => 'release', 'sold' => 'sell'];
    private const PHOTOS = [
        'front' => ['photo', 'photo_path', 'Foto depan'],
        'right' => ['photo_right', 'photo_right_path', 'Foto samping kanan'],
        'left' => ['photo_left', 'photo_left_path', 'Foto samping kiri'],
    ];
    private const CARD_FIELDS = [
        'id', 'brand', 'model', 'year', 'color', 'odometer', 'price', 'status', 'inventory_code', 'revision',
        'photo_path', 'photo_right_path', 'photo_left_path',
    ];

    private function inventory(): Builder
    {
        // Older local installations have reference cards, not actual inventory.
        return DB::table('showroom_units')->whereNull('demo_key');
    }

    public function index(Request $request)
    {
        $this->requireOwner($request);
        $filters = $request->validate([
            'q' => 'nullable|string|max:100',
            'brand' => 'nullable|string|max:60',
            'status' => ['nullable', Rule::in(self::STATUSES)],
            'sort' => ['nullable', Rule::in(['recent', 'low', 'high'])],
            'request_id' => 'sometimes|required|uuid',
            'page' => 'sometimes|required|integer|min:1|max:1000000',
            'per_page' => 'sometimes|required|integer|min:1|max:100',
        ]);
        $query = $this->inventory();
        if (isset($filters['request_id'])) {
            $query->where('request_actor_id', $request->user()->id)->where('request_id', strtolower($filters['request_id']));
        }
        if (isset($filters['brand'])) {
            $query->where('brand', $filters['brand']);
        }
        if (isset($filters['status'])) {
            $query->where('status', $filters['status']);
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

        if (!isset($filters['page'])) {
            return $query->limit(100)->get(self::CARD_FIELDS)->map($this->serialize(...));
        }
        $page = PilotPage::get($query, self::CARD_FIELDS, (int) $filters['page'], (int) ($filters['per_page'] ?? 20));
        $page['data'] = array_map($this->serialize(...), $page['data']);
        $page['brands'] = $this->inventory()->distinct()->orderBy('brand')->limit(100)->pluck('brand')->all();

        return $page;
    }

    public function show(Request $request, int $unit)
    {
        $this->requireOwner($request);

        return $this->serialize($this->find($unit));
    }

    public function save(Request $request, ?int $unit = null)
    {
        $this->requireOwner($request);
        $rules = [
            'brand' => 'required|string|max:60',
            'model' => 'required|string|max:100',
            'year' => 'required|integer|min:1900|max:'.(now()->year + 1),
            'color' => 'required|string|max:60',
            'odometer' => 'required|integer|min:0|max:9999999',
            'price' => 'required|integer|min:1|max:2000000000',
            'status' => ['required', Rule::in(self::STATUSES)],
            'condition_notes' => 'required|string|max:3000',
        ];
        $command = $unit === null ? 'request_id' : 'revision';
        $rules[$command] = $unit === null ? 'required|uuid' : 'required|integer|min:1|max:4294967294';
        foreach (self::PHOTOS as [$field]) {
            $rules[$field] = 'nullable|file|max:5120';
        }
        $data = $request->validate($rules, [
            'required' => ':attribute wajib diisi.',
            'integer' => ':attribute harus berupa bilangan bulat.',
            'min.numeric' => ':attribute minimal :min.',
            'max.numeric' => ':attribute maksimal :max.',
            'max.string' => ':attribute maksimal :max karakter.',
            'max.file' => ':attribute maksimal 5 MB.',
            'file' => ':attribute harus berupa berkas foto.',
            'uploaded' => ':attribute gagal diterima. Pilih ulang foto, maksimal 5 MB.',
            'in' => 'Pilihan :attribute tidak berlaku.',
            'uuid' => 'ID percobaan simpan tidak valid.',
        ], [
            'brand' => 'Merek', 'model' => 'Model', 'year' => 'Tahun', 'color' => 'Warna', 'odometer' => 'Odometer',
            'price' => 'Harga jual', 'status' => 'Status', 'condition_notes' => 'Catatan kondisi',
            'request_id' => 'ID percobaan simpan', 'revision' => 'Revisi unit',
            'photo' => 'Foto depan', 'photo_right' => 'Foto samping kanan', 'photo_left' => 'Foto samping kiri',
        ]);
        $previous = $unit === null ? null : $this->find($unit);
        if ($previous) {
            abort_unless(in_array($previous->status, self::EDITABLE_STATUSES, true), 409, 'Unit berstatus Terjual atau Dipesan tidak dapat diubah melalui katalog.');
            abort_unless((int) $previous->revision === (int) $data['revision'], 409, 'Unit sudah diubah di perangkat lain. Tinjau versi terbaru sebelum menyimpan.');
        }
        if (!in_array($data['status'], self::EDITABLE_STATUSES, true)) {
            throw ValidationException::withMessages(['status' => 'Status Dipesan dan Terjual memerlukan transaksi, bukan perubahan katalog.']);
        }
        foreach (['year', 'odometer', 'price'] as $field) {
            $data[$field] = (int) $data[$field];
        }
        $fields = array_intersect_key($data, array_flip(['brand', 'model', 'year', 'color', 'odometer', 'price', 'status', 'condition_notes']));
        $requestId = $unit === null ? strtolower($data['request_id']) : null;
        $actor = (int) $request->user()->id;
        $requestHash = null;
        if ($requestId !== null) {
            $requestHash = $this->requestHash($fields, $data);
            if ($replay = $this->replay($actor, $requestId, $requestHash)) {
                return response()->json($this->serialize($replay) + ['replayed_request' => true]);
            }
        }

        $paths = [];
        $saved = null;
        try {
            foreach (self::PHOTOS as [$field, $column]) {
                if (!isset($data[$field])) {
                    continue;
                }
                try {
                    $paths[$column] = PilotImage::store($data[$field], 'pilot/showroom');
                } catch (ValidationException $error) {
                    throw ValidationException::withMessages([$field => $error->errors()['photo']]);
                }
            }
            $saved = DB::transaction(function () use ($request, $previous, $fields, $paths, $actor, $requestId, $requestHash) {
                $values = $fields + $paths + ['updated_at' => now()];
                $table = DB::table('showroom_units');
                if ($previous) {
                    $id = $previous->id;
                    $changed = $table->where('id', $id)->where('revision', $previous->revision)->update($values + [
                        'revision' => (int) $previous->revision + 1,
                    ]);
                    abort_unless($changed === 1, 409, 'Unit sudah diubah di perangkat lain. Tinjau versi terbaru sebelum menyimpan.');
                } else {
                    $id = $table->insertGetId($values + [
                        'request_actor_id' => $actor, 'request_id' => $requestId, 'request_hash' => $requestHash, 'created_at' => now(),
                    ]);
                    $table->where('id', $id)->update(['inventory_code' => sprintf('SHR-%06d', $id)]);
                }
                $row = $this->find($id);
                $this->requirePhotos($row);
                PilotAudit::record($request, $previous ? 'update' : 'create', 'showroom', $id,
                    $previous ? $this->auditState($previous) : [], $this->auditState($row) + [
                        'changed_fields' => array_keys(array_filter($fields, fn ($value, $field) => !$previous || $value !== $previous->$field, ARRAY_FILTER_USE_BOTH)),
                        'replaced_photo_fields' => array_keys($paths),
                    ]);

                return $row;
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            if ($requestId === null || !($replay = $this->replay($actor, $requestId, $requestHash))) {
                throw $error;
            }

            return response()->json($this->serialize($replay) + ['replayed_request' => true]);
        } finally {
            if ($saved === null) {
                $this->deletePhotos(array_values($paths));
            }
        }
        if ($previous) {
            $oldPaths = [];
            foreach (array_keys($paths) as $column) {
                if (str_starts_with($previous->$column ?? '', 'pilot/showroom/')) {
                    $oldPaths[] = $previous->$column;
                }
            }
            $this->deletePhotos($oldPaths);
        }

        return response()->json($this->serialize($saved), $previous ? 200 : 201);
    }

    public function status(Request $request, int $unit)
    {
        $this->requireOwner($request);
        $data = $request->validate([
            'status' => ['required', Rule::in(['available', 'reserved', 'sold'])],
            'revision' => 'required|integer|min:1|max:4294967294',
        ], [
            'required' => ':attribute wajib diisi.',
            'integer' => ':attribute harus berupa bilangan bulat.',
            'in' => 'Pilihan :attribute tidak berlaku.',
        ], [
            'status' => 'Status', 'revision' => 'Revisi unit',
        ]);
        $previous = $this->find($unit);
        abort_unless((int) $previous->revision === (int) $data['revision'], 409,
            'Unit sudah diubah di perangkat lain. Tinjau versi terbaru sebelum menyimpan.');
        $target = $data['status'];
        $allowed = self::STATUS_TRANSITIONS[$previous->status] ?? [];
        if (!in_array($target, $allowed, true)) {
            abort(409, $previous->status === 'sold'
                ? 'Unit sudah terjual. Status final dan tidak dapat diubah.'
                : 'Status unit tidak dapat diubah ke status tersebut.');
        }
        $saved = DB::transaction(function () use ($request, $previous, $target) {
            $changed = DB::table('showroom_units')->where('id', $previous->id)
                ->where('revision', (int) $previous->revision)
                ->update([
                    'status' => $target,
                    'revision' => (int) $previous->revision + 1,
                    'updated_at' => now(),
                ]);
            abort_unless($changed === 1, 409, 'Unit sudah diubah di perangkat lain. Tinjau versi terbaru sebelum menyimpan.');
            $row = $this->find($previous->id);
            PilotAudit::record($request, self::STATUS_ACTIONS[$target], 'showroom', $row->id,
                $this->auditState($previous), $this->auditState($row));

            return $row;
        }, 3);

        return response()->json($this->serialize($saved));
    }

    public function photo(Request $request, int $unit, ?string $side = null)
    {
        $this->requireOwner($request);
        $column = self::PHOTOS[$side ?? 'front'][1] ?? abort(404, 'Sudut foto tidak ditemukan.');
        $path = $this->find($unit)->$column;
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

    private function requestHash(array $fields, array $data): string
    {
        ksort($fields);
        foreach (self::PHOTOS as [$field]) {
            if (isset($data[$field])) {
                $fields[$field] = hash_file('sha256', $data[$field]->getPathname());
                if ($fields[$field] === false) {
                    throw new RuntimeException('Foto gagal dibaca.');
                }
            }
        }

        return hash('sha256', json_encode($fields, JSON_THROW_ON_ERROR));
    }

    private function replay(int $actor, string $requestId, string $requestHash): ?object
    {
        $row = $this->inventory()->where('request_actor_id', $actor)->where('request_id', $requestId)->first();
        abort_if($row !== null && !hash_equals($row->request_hash ?? '', $requestHash), 409,
            'Percobaan sebelumnya sudah mencatat unit '.($row->inventory_code ?? '').' dengan data berbeda. Periksa katalog sebelum menambah unit baru.');

        return $row;
    }

    private function requirePhotos(object $unit): void
    {
        if ($unit->status !== 'available') {
            return;
        }
        $disk = Storage::disk('local');
        $errors = [];
        foreach (self::PHOTOS as [$field, $column, $label]) {
            if (!$unit->$column || !$disk->exists($unit->$column)) {
                $errors[$field] = "$label wajib ada untuk status Tersedia.";
            }
        }
        if ($errors) {
            throw ValidationException::withMessages($errors);
        }
    }

    private function deletePhotos(array $paths): void
    {
        if (!$paths) {
            return;
        }
        try {
            Storage::disk('local')->delete($paths);
        } catch (Throwable $error) {
            report($error);
        }
    }

    private function auditState(object $unit): array
    {
        return [
            'revision' => (int) $unit->revision,
            'inventory_code' => $unit->inventory_code,
            'status' => $unit->status,
            'price' => (int) $unit->price,
            'photos' => array_keys(array_filter(self::PHOTOS, fn ($photo) => $unit->{$photo[1]} !== null)),
        ];
    }

    private function find(int $unit): object
    {
        return $this->inventory()->find($unit) ?? abort(404, 'Unit tidak ditemukan.');
    }

    private function serialize(object $unit): array
    {
        return array_diff_key((array) $unit, array_flip([
            'photo_path', 'photo_right_path', 'photo_left_path', 'demo_key', 'request_actor_id', 'request_id', 'request_hash', 'updated_at', 'created_at',
        ])) + [
            'has_photo' => $unit->photo_path !== null,
            'has_photo_right' => $unit->photo_right_path !== null,
            'has_photo_left' => $unit->photo_left_path !== null,
            // Keep the response compatible with clients from before the upgrade.
            'is_demo' => false,
            'reference_photo' => null,
        ];
    }

    private function requireOwner(Request $request): void
    {
        abort_unless($request->user()?->role === 'owner', 403, 'Hanya Owner yang dapat membuka katalog showroom.');
    }
}
