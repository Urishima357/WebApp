<?php

namespace App\Modules\Showroom;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Throwable;

class PilotShowroom
{
    private const STATUSES = ['draft', 'available', 'reserved', 'sold', 'archived'];
    private const CARD_FIELDS = ['id', 'brand', 'model', 'year', 'color', 'odometer', 'price', 'status'];

    public function index(Request $request)
    {
        $this->requireOwner($request);

        return DB::table('showroom_units')->orderByDesc('id')->get([...self::CARD_FIELDS, 'photo_path', 'demo_key'])
            ->map($this->serialize(...));
    }

    public function show(Request $request, int $unit)
    {
        $this->requireOwner($request);

        return $this->serialize($this->find($unit));
    }

    public function save(Request $request, ?int $unit = null)
    {
        $this->requireOwner($request);
        $data = $request->validate([
            'brand' => 'required|string|max:60',
            'model' => 'required|string|max:100',
            'year' => 'required|integer|min:1900|max:'.(date('Y') + 1),
            'color' => 'required|string|max:60',
            'odometer' => 'required|integer|min:0|max:9999999',
            'price' => 'required|integer|min:1|max:2000000000',
            'status' => ['required', Rule::in(self::STATUSES)],
            'condition_notes' => 'required|string|max:3000',
            'photo' => 'nullable|file|image|mimes:jpg,jpeg,png,webp|max:5120|dimensions:max_width=6000,max_height=6000',
        ]);
        $disk = Storage::disk('local');
        $photo = isset($data['photo']) ? $disk->putFile('pilot/showroom', $data['photo']) : null;
        abort_if(isset($data['photo']) && !$photo, 500, 'Foto unit gagal disimpan.');
        unset($data['photo']);

        try {
            [$id, $previousPhoto] = DB::transaction(function () use ($unit, $data, $photo) {
                $table = DB::table('showroom_units');
                $values = $data + ['updated_at' => now()];
                if ($photo) {
                    $values['photo_path'] = $photo;
                }
                if ($unit === null) {
                    return [$table->insertGetId($values + ['created_at' => now()]), null];
                }
                $previous = (clone $table)->lockForUpdate()->find($unit);
                abort_unless($previous !== null, 404, 'Unit tidak ditemukan.');
                abort_if($previous->demo_key !== null, 422, 'Unit contoh tidak dapat diedit. Tambahkan unit baru untuk stok showroom.');
                $table->where('id', $unit)->update($values);

                return [$unit, $previous->photo_path];
            });
        } catch (Throwable $error) {
            if ($photo) {
                $disk->delete($photo);
            }
            throw $error;
        }
        if ($photo && $previousPhoto) {
            $disk->delete($previousPhoto);
        }

        return response()->json($this->serialize($this->find($id)), $unit === null ? 201 : 200);
    }

    public function photo(Request $request, int $unit)
    {
        $this->requireOwner($request);
        $row = $this->find($unit);
        $disk = Storage::disk('local');
        abort_unless($row->photo_path && $disk->exists($row->photo_path), 404);

        return $disk->response($row->photo_path, null, [
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private function find(int $unit): object
    {
        return DB::table('showroom_units')->find($unit) ?? abort(404, 'Unit tidak ditemukan.');
    }

    private function serialize(object $unit): array
    {
        $data = (array) $unit;
        unset($data['photo_path'], $data['demo_key'], $data['updated_at'], $data['created_at']);

        return $data + [
            'has_photo' => $unit->photo_path !== null,
            'is_demo' => $unit->demo_key !== null,
            'reference_photo' => match ($unit->demo_key) {
                'demo-beat' => 'beat',
                'demo-nmax' => 'nmax',
                'demo-scoopy' => 'scoopy',
                default => null,
            },
        ];
    }

    private function requireOwner(Request $request): void
    {
        abort_unless($request->user()->role === 'owner', 403, 'Hanya Owner yang dapat membuka katalog showroom.');
    }
}
