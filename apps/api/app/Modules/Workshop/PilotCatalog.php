<?php

namespace App\Modules\Workshop;

use App\Modules\Audit\PilotAudit;
use App\Support\PilotPage;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PilotCatalog
{
    public function index(Request $request): array
    {
        $user = $request->user();
        $data = $request->validate([
            'group' => ['sometimes', 'required', Rule::in(['customers', 'vehicles', 'catalog', 'parts', 'suppliers'])],
            'page' => 'sometimes|integer|min:1',
            'per_page' => 'sometimes|integer|min:1|max:100',
            'q' => 'nullable|string|max:100',
            'ids' => ['bail', 'sometimes', 'required', 'string', 'max:1999', 'regex:/\A[1-9][0-9]{0,18}(,[1-9][0-9]{0,18}){0,99}\z/'],
        ], ['ids.required' => 'Sertakan ID data yang ingin dimuat.']);
        $groups = ['catalog'];
        if ($user->canWork()) {
            array_push($groups, 'customers', 'vehicles');
        }
        if ($user->canReceive()) {
            $groups[] = 'suppliers';
        }
        if (!isset($data['group'])) {
            return DB::transaction(function () use ($groups, $user) {
                $result = ['catalog' => [], 'customers' => [], 'vehicles' => [], 'suppliers' => []];
                foreach ($groups as $group) {
                    [$query, $columns] = $this->groupQuery($group, $user);
                    $result[$group] = $this->formatRows($group, $query->limit(100)->get($columns)->all());
                }

                return $result;
            });
        }

        $group = $data['group'];
        abort_unless($group === 'parts' || in_array($group, $groups, true), 403, 'Akun ini tidak memiliki akses ke daftar tersebut.');
        [$query, $columns] = $this->groupQuery($group, $user);
        $ids = $this->ids($data['ids'] ?? null);
        if ($ids) {
            $query->whereIn($this->idColumn($group), $ids);
        } elseif (isset($data['q']) && ($term = Str::trim($data['q'])) !== '') {
            $this->search($query, $group, $term);
        }

        return DB::transaction(function () use ($query, $columns, $group, $data, $ids) {
            $page = PilotPage::get($query, $columns, (int) ($data['page'] ?? 1), (int) ($data['per_page'] ?? max(20, count($ids))));
            $page['data'] = $this->formatRows($group, $page['data']);

            return $page;
        });
    }

    public function customer(Request $request): JsonResponse
    {
        abort_unless($request->user()->canWork(), 403);
        $this->normalizeFields($request, ['phone']);
        $data = $request->validate([
            'name' => 'required|string|max:120',
            'phone' => 'nullable|string|max:32',
            'confirm_duplicate' => 'sometimes|boolean',
        ], [], ['confirm_duplicate' => 'konfirmasi duplikat']);
        $phone = $data['phone'] ?? null;
        $key = self::phoneKey($phone);
        $id = DB::transaction(function () use ($request, $data, $phone, $key) {
            $duplicate = $key !== null && $this->hasDuplicate('customers', 'phone_key', $key);
            if ($duplicate && !($data['confirm_duplicate'] ?? false)) {
                return null;
            }
            $id = DB::table('customers')->insertGetId(['name' => $data['name'], 'phone' => $phone, 'phone_key' => $key]);
            PilotAudit::record($request, 'customer.create', 'catalog', $id, [], [
                'has_contact' => $phone !== null, 'duplicate_confirmed' => $duplicate,
            ]);

            return $id;
        }, 3);
        if ($id === null) {
            return $this->duplicate('phone', 'Kemungkinan duplikat: nomor telepon sudah tercatat. Gunakan pelanggan yang ada atau konfirmasi jika berbeda.');
        }

        return response()->json(['id' => $id], 201);
    }

    public function vehicle(Request $request): JsonResponse
    {
        abort_unless($request->user()->canWork(), 403);
        $this->normalizeFields($request, ['plate', 'frame', 'engine'], true);
        $data = $request->validate([
            'customer_id' => 'bail|required|integer|exists:customers,id',
            'model' => 'required|string|max:120',
            'plate' => 'nullable|string|max:20',
            'frame' => 'bail|nullable|string|max:40|unique:vehicles,frame',
            'engine' => 'bail|nullable|string|max:40|unique:vehicles,engine',
            'confirm_duplicate' => 'sometimes|boolean',
        ], [], ['confirm_duplicate' => 'konfirmasi duplikat']);
        $key = self::plateKey($data['plate'] ?? null);
        try {
            $id = DB::transaction(function () use ($request, $data, $key) {
                $duplicate = $key !== null && $this->hasDuplicate('vehicles', 'plate_key', $key);
                if ($duplicate && !($data['confirm_duplicate'] ?? false)) {
                    return null;
                }
                $id = DB::table('vehicles')->insertGetId([
                    'customer_id' => (int) $data['customer_id'],
                    'model' => $data['model'],
                    'plate' => $data['plate'] ?? null,
                    'frame' => $data['frame'] ?? null,
                    'engine' => $data['engine'] ?? null,
                    'plate_key' => $key,
                ]);
                PilotAudit::record($request, 'vehicle.create', 'catalog', $id, [], [
                    'customer_id' => (int) $data['customer_id'], 'duplicate_confirmed' => $duplicate,
                ]);

                return $id;
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            $this->rethrowUnique($error, 'vehicles', ['frame' => 'Nomor rangka', 'engine' => 'Nomor mesin']);
        }
        if ($id === null) {
            return $this->duplicate('plate', 'Kemungkinan duplikat: nomor polisi sudah tercatat. Gunakan motor yang ada atau konfirmasi jika berbeda.');
        }

        return response()->json(['id' => $id], 201);
    }

    public function supplier(Request $request): JsonResponse
    {
        abort_unless($request->user()->role === 'owner', 403);
        $data = $request->validate(['name' => 'bail|required|string|max:120|unique:suppliers,name']);
        try {
            $id = DB::transaction(function () use ($request, $data) {
                $id = DB::table('suppliers')->insertGetId($data);
                PilotAudit::record($request, 'supplier.create', 'catalog', $id);

                return $id;
            });
        } catch (UniqueConstraintViolationException $error) {
            $this->rethrowUnique($error, 'suppliers', ['name' => 'Nama pemasok']);
        }

        return response()->json(['id' => $id], 201);
    }

    public function item(Request $request): JsonResponse
    {
        abort_unless($request->user()->role === 'owner', 403);
        $data = $request->validate([
            'code' => 'bail|required|string|max:32|unique:catalog,code',
            'kind' => ['required', Rule::in(['part', 'service'])],
            'name' => 'required|string|max:120',
            'unit' => 'required|string|max:24',
            'price' => 'required|integer|min:0|max:100000000',
        ]);
        try {
            $id = DB::transaction(function () use ($request, $data) {
                $id = DB::table('catalog')->insertGetId($data);
                PilotAudit::record($request, 'item.create', 'catalog', $id, [], [
                    'inventory_code' => $data['code'], 'kind' => $data['kind'], 'price' => (int) $data['price'],
                ]);

                return $id;
            });
        } catch (UniqueConstraintViolationException $error) {
            $this->rethrowUnique($error, 'catalog', ['code' => 'Kode katalog']);
        }

        return response()->json(['id' => $id], 201);
    }

    // Persisted and indexed by the migration; keep normalization identical for reads and writes.
    public static function phoneKey(?string $phone): ?string
    {
        $digits = preg_replace('/[^0-9]/', '', $phone ?? '');
        foreach (['0062', '62'] as $countryCode) {
            if (str_starts_with($digits, $countryCode) && strlen($digits) > strlen($countryCode)) {
                return '0'.ltrim(substr($digits, strlen($countryCode)), '0');
            }
        }

        return $digits === '' ? null : $digits;
    }

    public static function plateKey(?string $plate): ?string
    {
        $key = preg_replace('/[^A-Z0-9]/', '', strtoupper($plate ?? ''));

        return $key === '' ? null : $key;
    }

    private function groupQuery(string $group, $user): array
    {
        switch ($group) {
            case 'customers':
                return [DB::table('customers')->orderBy('name')->orderBy('id'), ['id', 'name', 'phone_key']];
            case 'vehicles':
                return [DB::table('vehicles as v')->join('customers as c', 'c.id', '=', 'v.customer_id')
                    ->orderBy('v.model')->orderBy('v.id'), ['v.id', 'v.customer_id', 'v.model', 'v.plate', 'c.name as customer']];
            case 'suppliers':
                return [DB::table('suppliers')->orderBy('name')->orderBy('id'), ['id', 'name']];
            default:
                $columns = ['id', 'name', 'code', 'kind', 'unit', 'balance'];
                if ($user->canWork()) {
                    $columns[] = 'price';
                }
                if ($user->role === 'owner') {
                    $columns[] = 'average_cost';
                }
                $query = DB::table('catalog')->orderBy('name')->orderBy('id');
                if ($group === 'parts') {
                    $query->where('kind', 'part');
                }

                return [$query, $columns];
        }
    }

    private function search(Builder $query, string $group, string $term): void
    {
        $prefix = $this->prefix($term);
        switch ($group) {
            case 'customers':
                $query->where(function (Builder $match) use ($term, $prefix) {
                    $match->whereRaw("name LIKE ? ESCAPE '!'", [$prefix]);
                    if (preg_match('/\A[0-9+().\-\s]+\z/u', $term) && ($phone = self::phoneKey($term)) !== null) {
                        $match->orWhereRaw("phone_key LIKE ? ESCAPE '!'", [$this->prefix($phone)]);
                    }
                    $related = DB::table('vehicles')->select('customer_id');
                    $this->matchVehicle($related, 'vehicles', $term);
                    $match->orWhereIn('id', $related);
                });
                break;
            case 'vehicles':
                $query->where(function (Builder $match) use ($term, $prefix) {
                    $this->matchVehicle($match, 'v', $term);
                    $match->orWhereRaw("c.name LIKE ? ESCAPE '!'", [$prefix]);
                });
                break;
            case 'suppliers':
                $query->whereRaw("name LIKE ? ESCAPE '!'", [$prefix]);
                break;
            default:
                $query->where(fn (Builder $match) => $match->whereRaw("name LIKE ? ESCAPE '!'", [$prefix])
                    ->orWhereRaw("code LIKE ? ESCAPE '!'", [$prefix]));
        }
    }

    private function matchVehicle(Builder $query, string $table, string $term): void
    {
        $query->whereRaw("$table.model LIKE ? ESCAPE '!'", [$this->prefix($term)]);
        if (($plate = self::plateKey($term)) !== null) {
            $query->orWhereRaw("$table.plate_key LIKE ? ESCAPE '!'", [$this->prefix($plate)]);
        }
    }

    private function prefix(string $value): string
    {
        return strtr($value, ['!' => '!!', '%' => '!%', '_' => '!_']).'%';
    }

    private function idColumn(string $group): string
    {
        return $group === 'vehicles' ? 'v.id' : 'id';
    }

    private function ids(?string $list): array
    {
        if ($list === null) {
            return [];
        }
        $ids = [];
        foreach (explode(',', $list) as $value) {
            $id = filter_var($value, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
            if ($id === false) {
                throw ValidationException::withMessages(['ids' => 'Gunakan ID bilangan bulat positif yang dipisahkan koma.']);
            }
            $ids[] = $id;
        }

        return array_values(array_unique($ids));
    }

    private function formatRows(string $group, array $rows): array
    {
        if ($group === 'customers' && $rows !== []) {
            $vehicles = DB::table('vehicles')->whereIn('customer_id', array_column($rows, 'id'))
                ->orderBy('model')->orderBy('id')->get(['id', 'customer_id', 'model', 'plate'])->groupBy('customer_id');
            foreach ($rows as $row) {
                $key = $row->phone_key;
                $row->phone_hint = $key === null ? null : '••••'.(strlen($key) > 4 ? ' '.substr($key, -4) : '');
                $row->vehicles = $vehicles->get($row->id)?->map(fn ($vehicle) => [
                    'id' => (int) $vehicle->id, 'model' => $vehicle->model, 'plate' => $vehicle->plate,
                ])->all() ?? [];
                unset($row->phone_key);
            }
        }
        foreach ($rows as $row) {
            $row->id = (int) $row->id;
            if (isset($row->customer_id)) {
                $row->customer_id = (int) $row->customer_id;
            }
            if (isset($row->average_cost)) {
                $row->average_cost = (float) $row->average_cost;
            }
        }

        return $rows;
    }

    private function normalizeFields(Request $request, array $fields, bool $uppercase = false): void
    {
        foreach ($fields as $field) {
            if (is_string($value = $request->input($field))) {
                $value = Str::trim($value);
                $request->merge([$field => $value === '' ? null : ($uppercase ? mb_strtoupper($value, 'UTF-8') : $value)]);
            }
        }
    }

    private function hasDuplicate(string $table, string $column, string $key): bool
    {
        // Serialize check + insert even if the indexed value has no matching row yet.
        DB::table('catalog_write_locks')->where('scope', $table)->update(['scope' => $table]);

        return DB::table($table)->where($column, $key)->exists();
    }

    private function duplicate(string $field, string $message): JsonResponse
    {
        return response()->json(['message' => $message, 'errors' => [$field => [$message]]], 409);
    }

    private function rethrowUnique(UniqueConstraintViolationException $error, string $table, array $fields): never
    {
        foreach ($fields as $field => $label) {
            if ($error->index === "{$table}_{$field}_unique" || $error->columns === [$field]) {
                throw ValidationException::withMessages([$field => $label.' sudah digunakan.']);
            }
        }
        throw $error;
    }
}
