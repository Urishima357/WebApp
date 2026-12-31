<?php

namespace App\Modules\Customer;

use App\Modules\Workshop\PilotCatalog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PilotCustomerVehicles
{
    public function index(Request $request): JsonResponse
    {
        $customerId = PilotCustomerLink::ensureCustomerId((int) $request->user()->id);
        $rows = DB::table('vehicles')
            ->where('customer_id', $customerId)
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'data' => $rows->map(fn ($row) => $this->present($row))->all(),
        ]);
    }

    public function show(Request $request, int $vehicle): JsonResponse
    {
        $customerId = PilotCustomerLink::ensureCustomerId((int) $request->user()->id);
        $row = $this->findOwned($vehicle, $customerId);

        return response()->json(['vehicle' => $this->present($row)]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validatePayload($request);
        [$plate, $plateKey, $model, $year] = $this->normalize($data);
        $accountId = (int) $request->user()->id;

        $id = DB::transaction(function () use ($accountId, $plate, $plateKey, $model, $year) {
            $customerId = PilotCustomerLink::ensureCustomerId($accountId);
            DB::table('catalog_write_locks')->where('scope', 'vehicles')->update(['scope' => 'vehicles']);
            if (DB::table('vehicles')->where('customer_id', $customerId)->where('plate_key', $plateKey)->exists()) {
                throw ValidationException::withMessages(['plate' => 'Motor dengan nomor plat ini sudah ada di Garasi Saya.']);
            }

            return DB::table('vehicles')->insertGetId([
                'customer_id' => $customerId,
                'model' => $model,
                'year' => $year,
                'plate' => $plate,
                'plate_key' => $plateKey,
            ]);
        }, 3);

        $row = DB::table('vehicles')->where('id', $id)->first();

        return response()->json(['vehicle' => $this->present($row)], 201);
    }

    public function update(Request $request, int $vehicle): JsonResponse
    {
        $data = $this->validatePayload($request);
        [$plate, $plateKey, $model, $year] = $this->normalize($data);
        $accountId = (int) $request->user()->id;

        DB::transaction(function () use ($accountId, $vehicle, $plate, $plateKey, $model, $year) {
            $customerId = PilotCustomerLink::ensureCustomerId($accountId);
            $row = DB::table('vehicles')->where('id', $vehicle)->where('customer_id', $customerId)->lockForUpdate()->first();
            if (!$row) {
                abort(404, 'Motor tidak ditemukan.');
            }
            DB::table('catalog_write_locks')->where('scope', 'vehicles')->update(['scope' => 'vehicles']);
            $duplicate = DB::table('vehicles')
                ->where('customer_id', $customerId)
                ->where('plate_key', $plateKey)
                ->where('id', '!=', $vehicle)
                ->exists();
            if ($duplicate) {
                throw ValidationException::withMessages(['plate' => 'Motor dengan nomor plat ini sudah ada di Garasi Saya.']);
            }
            DB::table('vehicles')->where('id', $vehicle)->update([
                'model' => $model,
                'year' => $year,
                'plate' => $plate,
                'plate_key' => $plateKey,
            ]);
        }, 3);

        $row = DB::table('vehicles')->where('id', $vehicle)->first();

        return response()->json(['vehicle' => $this->present($row)]);
    }

    public function destroy(Request $request, int $vehicle): JsonResponse
    {
        $accountId = (int) $request->user()->id;

        DB::transaction(function () use ($accountId, $vehicle) {
            $customerId = PilotCustomerLink::ensureCustomerId($accountId);
            $row = DB::table('vehicles')->where('id', $vehicle)->where('customer_id', $customerId)->lockForUpdate()->first();
            if (!$row) {
                abort(404, 'Motor tidak ditemukan.');
            }
            if (DB::table('work_orders')->where('vehicle_id', $vehicle)->exists()
                || DB::table('bookings')->where('vehicle_id', $vehicle)->exists()) {
                throw ValidationException::withMessages([
                    'vehicle' => 'Motor tidak dapat dihapus karena sudah memiliki riwayat reservasi atau servis.',
                ]);
            }
            DB::table('vehicles')->where('id', $vehicle)->delete();
        }, 3);

        return response()->json(['message' => 'Motor berhasil dihapus.']);
    }

    private function validatePayload(Request $request): array
    {
        return $request->validate([
            'plate' => ['required', 'string', 'max:20'],
            'model' => ['required', 'string', 'max:120'],
            'year' => ['nullable', 'integer', 'min:1900', 'max:2100'],
        ], [
            'plate.required' => 'Nomor plat wajib diisi.',
            'plate.max' => 'Nomor plat maksimal 20 karakter.',
            'model.required' => 'Merek/tipe motor wajib diisi.',
            'model.max' => 'Merek/tipe motor maksimal 120 karakter.',
            'year.integer' => 'Tahun motor harus berupa angka.',
            'year.min' => 'Tahun motor tidak valid.',
            'year.max' => 'Tahun motor tidak valid.',
        ]);
    }

    private function normalize(array $data): array
    {
        $plate = mb_strtoupper(trim($data['plate']), 'UTF-8');
        $plateKey = PilotCatalog::plateKey($plate);
        $model = trim($data['model']);
        if ($plate === '' || $plateKey === null) {
            throw ValidationException::withMessages(['plate' => 'Nomor plat tidak valid.']);
        }
        if ($model === '') {
            throw ValidationException::withMessages(['model' => 'Merek/tipe motor wajib diisi.']);
        }

        return [$plate, $plateKey, $model, isset($data['year']) ? (int) $data['year'] : null];
    }

    private function findOwned(int $vehicle, int $customerId): object
    {
        $row = DB::table('vehicles')->where('id', $vehicle)->where('customer_id', $customerId)->first();
        abort_if(!$row, 404, 'Motor tidak ditemukan.');

        return $row;
    }

    private function present(object $row): array
    {
        return [
            'id' => (int) $row->id,
            'plate' => $row->plate,
            'model' => $row->model,
            'year' => $row->year === null ? null : (int) $row->year,
        ];
    }
}
