<?php

namespace App\Modules\Workshop;

use App\Modules\Audit\PilotAudit;
use App\Modules\Inventory\PilotInventory;
use App\Modules\Media\PilotImage;
use App\Support\PilotNumbers;
use App\Support\PilotPage;
use Brick\Math\BigDecimal;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PilotWorkOrders
{
    private const OPEN = ['Inspeksi', 'Menunggu Persetujuan', 'Menunggu Barang', 'Dikerjakan'];
    private const COLUMNS = [
        'work_orders.id', 'work_orders.number', 'work_orders.status', 'work_orders.version', 'work_orders.revision',
        'work_orders.estimate_adjustment_required', 'work_orders.complaint', 'work_orders.inspection', 'work_orders.mechanic',
        'work_orders.opened_at', 'work_orders.cancel_reason', 'work_orders.cancelled_at', 'work_orders.handed_over_at',
        'work_orders.booking_id', 'linked_booking.booking_number', 'linked_booking.queue_number',
        'vehicles.model', 'vehicles.plate', 'customers.name as customer', 'current_approval.decision as approval_decision',
    ];

    public function index(Request $request)
    {
        abort_unless($request->user()->canWork(), 403);
        $data = $request->validate([
            'page' => 'sometimes|integer|min:1', 'per_page' => 'sometimes|integer|min:1|max:100',
            'q' => 'nullable|string|max:120',
            'status' => ['nullable', Rule::in([...self::OPEN, 'Draft', 'Disetujui', 'Ditolak', 'Siap Diambil', 'Selesai', 'Dibatalkan'])],
        ]);
        $query = $this->workQuery()->latest('work_orders.id');
        if (isset($data['status'])) {
            if (in_array($data['status'], ['Disetujui', 'Ditolak'], true)) {
                $query->where('work_orders.status', 'Menunggu Persetujuan')
                    ->where('current_approval.decision', strtolower($data['status']));
            } else {
                $query->where('work_orders.status', $data['status']);
                if ($data['status'] === 'Menunggu Persetujuan') {
                    $query->whereNull('current_approval.decision');
                }
            }
        }
        if (($data['q'] ?? '') !== '') {
            $literal = '%'.strtr($data['q'], ['!' => '!!', '%' => '!%', '_' => '!_']).'%';
            $query->where(function ($matches) use ($literal) {
                // Both the MySQL app collation and SQLite LIKE handle ASCII case by default.
                foreach (['work_orders.number', 'customers.name', 'vehicles.plate', 'vehicles.model', 'work_orders.mechanic'] as $column) {
                    $matches->orWhereRaw("$column LIKE ? ESCAPE '!'", [$literal]);
                }
            });
        }
        if (isset($data['page'])) {
            // The workbench needs labels, not complaints, cancellation reasons or inspection notes.
            $result = DB::transaction(fn () => PilotPage::get($query, [
                'work_orders.id', 'work_orders.number', 'work_orders.status', 'work_orders.revision', 'work_orders.version',
                'linked_booking.queue_number',
                'vehicles.model', 'vehicles.plate', 'customers.name as customer', 'current_approval.decision as approval_decision',
            ], (int) $data['page'], (int) ($data['per_page'] ?? 20)));
            $result['data'] = array_map(fn ($row) => $this->withQueueCode($row), $result['data']);
            return $result;
        }
        return $query->limit(100)->get(self::COLUMNS)->map(fn ($row) => $this->withQueueCode($row));
    }

    public function store(Request $request)
    {
        abort_unless($request->user()->canWork(), 403);
        $input = $request->validate([
            'request_id' => 'required|uuid',
            'vehicle_id' => 'required|integer|exists:vehicles,id',
            'complaint' => 'required|string|max:1500',
        ]);
        $input['request_id'] = strtolower($input['request_id']);
        $actor = (int) $request->user()->id;
        try {
            $id = DB::transaction(function () use ($input, $actor, $request) {
                DB::table('users')->where('id', $actor)->lockForUpdate()->first();
                $existing = DB::table('work_orders')->where('request_id', $input['request_id'])->first();
                if ($existing) {
                    return $this->sameCreation($existing, $input, $actor);
                }
                $at = now();
                $number = PilotNumbers::next('WO', $at);
                $id = DB::table('work_orders')->insertGetId([
                    ...$input,
                    'number' => $number,
                    'opened_by' => $actor,
                    'status' => 'Inspeksi',
                    'opened_at' => $at,
                ]);
                PilotAudit::record($request, 'create', 'workshop', $id, [], [
                    'number' => $number, 'status' => 'Inspeksi', 'version' => 0, 'revision' => 1,
                ]);
                return $id;
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            // Distinct accounts racing the same request cannot produce a duplicate WO.
            $existing = DB::table('work_orders')->where('request_id', $input['request_id'])->first();
            if (!$existing) {
                throw $error;
            }
            $id = $this->sameCreation($existing, $input, $actor);
        }
        return response()->json(['id' => $id], 201);
    }

    public function storeFromBooking(Request $request, int $booking)
    {
        abort_unless($request->user()->canWork(), 403);
        $data = $request->validate(['request_id' => 'required|uuid']);
        $data['request_id'] = strtolower($data['request_id']);
        $actor = (int) $request->user()->id;
        try {
            $id = DB::transaction(function () use ($booking, $data, $actor, $request) {
                $source = DB::table('bookings')->where('id', $booking)->lockForUpdate()->first();
                abort_unless($source, 404, 'Booking tidak ditemukan.');
                $existing = DB::table('work_orders')->where('booking_id', $booking)->first(['id']);
                if ($existing) {
                    return (int) $existing->id;
                }
                if ($source->status === 'cancelled') {
                    abort(409, 'Booking sudah dibatalkan.');
                }
                if ($source->status !== 'booked') {
                    abort(409, 'Booking tidak aktif.');
                }
                if ($source->vehicle_id === null) {
                    throw ValidationException::withMessages([
                        'booking' => 'Motor booking belum tertaut ke pelanggan. Daftarkan motor di menu Pelanggan lalu buat WO manual.',
                    ]);
                }
                $vehicle = DB::table('vehicles')->where('id', $source->vehicle_id)->first(['id']);
                abort_if(!$vehicle, 409, 'Motor booking sudah tidak tersedia.');
                $now = now();
                $number = PilotNumbers::next('WO', $now);
                $id = DB::table('work_orders')->insertGetId([
                    'request_id' => $data['request_id'],
                    'number' => $number,
                    'booking_id' => $booking,
                    'vehicle_id' => $vehicle->id,
                    'opened_by' => $actor,
                    'status' => 'Inspeksi',
                    'complaint' => $source->complaint,
                    'opened_at' => $now,
                ]);
                DB::table('bookings')->where('id', $booking)->update([
                    'status' => 'arrived',
                    'arrived_at' => $now,
                    'updated_at' => $now,
                ]);
                PilotAudit::record($request, 'create', 'workshop', $id, [], [
                    'number' => $number, 'status' => 'Inspeksi', 'version' => 0, 'revision' => 1,
                    'booking_number' => $source->booking_number,
                ]);
                return $id;
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            $existing = DB::table('work_orders')->where('booking_id', $booking)->first(['id']);
            if (!$existing) {
                throw $error;
            }
            $id = (int) $existing->id;
        }
        return response()->json(['id' => $id], 201);
    }

    public function show(Request $request, int $work)
    {
        abort_unless($request->user()->canWork(), 403);
        return DB::transaction(function () use ($work) {
            // All changes lock this parent row. Keep version, approval, stock and invoice from the same state.
            abort_unless(DB::table('work_orders')->where('id', $work)->sharedLock()->first(['id']), 404);
            $record = $this->workQuery()->where('work_orders.id', $work)->first(self::COLUMNS);
            abort_unless($record, 404);
            $record = $this->withQueueCode($record);
            $lines = $this->lines($record);
            $issued = $this->issued($work);
            $names = $lines->pluck('name', 'catalog_id');
            $fallback = DB::table('catalog')->whereIn('id', $issued->keys()->all())->pluck('name', 'id');
            return [
                ...((array) $record),
                'estimate_adjustment_required' => (bool) $record->estimate_adjustment_required,
                'lines' => $lines,
                'total' => $this->total($lines),
                'issued' => $issued->map(fn (int $quantity, int $id) => [
                    'catalog_id' => $id, 'name' => $names[$id] ?? $fallback[$id], 'quantity' => $quantity,
                ])->values(),
                'photos' => DB::table('work_photos')->where('work_order_id', $work)->orderBy('id')->get(['id', 'kind']),
                'approval' => $this->approval($record),
                'invoice' => DB::table('invoices')->where('work_order_id', $work)
                    ->join('users', 'users.id', '=', 'invoices.paid_by')->first(['invoices.*', 'users.name as cashier']),
            ];
        }, 3);
    }

    public function estimate(Request $request, int $work)
    {
        $data = $this->input($request, [
            'version' => 'required|integer|min:0',
            'inspection' => 'required|string|max:1500',
            'mechanic' => 'required|string|max:120',
            'lines' => 'required|array|list|min:1|max:50',
            'lines.*' => 'required|array:catalog_id,quantity',
            'lines.*.catalog_id' => 'required|integer|distinct|exists:catalog,id',
            'lines.*.quantity' => 'required|integer|min:1|max:10000',
        ]);
        $data['lines'] = array_map(fn ($line) => ['catalog_id' => (int) $line['catalog_id'], 'quantity' => (int) $line['quantity']], $data['lines']);

        return $this->command($request, $work, 'estimate', $data, function ($record) use ($data, $request) {
            $this->expectVersion($record, $data);
            $this->expectRevision($record, $data);
            abort_unless(in_array($record->status, self::OPEN, true), 409, 'Estimasi WO sudah ditutup.');
            $this->unpaid($record);
            $issued = $this->issued($record->id);
            $quantities = collect($data['lines'])->keyBy('catalog_id');
            $previous = $this->lines($record);
            $snapshots = $previous->keyBy('catalog_id');
            $priorQuantities = $snapshots->map(fn ($line) => (int) $line->quantity)->sortKeys()->all();
            if (!$record->estimate_adjustment_required && $priorQuantities === $quantities->map(fn ($line) => $line['quantity'])->sortKeys()->all()
                && $data['inspection'] === $record->inspection && $data['mechanic'] === $record->mechanic
                && $this->approval($record)?->decision !== 'ditolak') {
                return ['version' => (int) $record->version, 'revision' => (int) $record->revision, 'unchanged' => true];
            }
            foreach ($issued as $id => $quantity) {
                abort_if(($quantities[$id]['quantity'] ?? 0) < $quantity, 409,
                    'Catat pengembalian sebelum menghapus atau mengurangi jumlah barang yang sudah keluar.');
            }
            $catalog = DB::table('catalog')->whereIn('id', $quantities->keys())->get()->keyBy('id');
            $version = (int) $record->version + 1;
            $lines = $quantities->map(function ($line) use ($record, $version, $catalog, $snapshots) {
                // Retain the agreed price of an existing line even after the master price changes.
                $item = $snapshots[$line['catalog_id']] ?? $catalog[$line['catalog_id']];
                return [
                    ...$line,
                    'work_order_id' => $record->id,
                    'version' => $version,
                    'name' => $item->name,
                    'kind' => $item->kind,
                    'price' => $item->price,
                ];
            })->values();
            DB::table('work_lines')->insert($lines->all());
            $revision = $this->commit($request, $record, 'estimate', [
                'status' => 'Menunggu Persetujuan', 'version' => $version,
                'inspection' => $data['inspection'], 'mechanic' => $data['mechanic'], 'estimate_adjustment_required' => false,
            ], ['lines' => $this->auditLines($previous), 'total' => $this->total($previous)], [
                'lines' => $this->auditLines($lines), 'total' => $this->total($lines),
            ]);
            return ['version' => $version, 'revision' => $revision];
        });
    }

    public function approve(Request $request, int $work)
    {
        $data = $this->input($request, [
            'version' => 'required|integer|min:1', 'name' => 'required|string|max:120',
            'method' => 'required|in:langsung,telepon,whatsapp', 'decision' => 'required|in:disetujui,ditolak',
        ]);
        return $this->command($request, $work, 'approval', $data, function ($record) use ($data, $request) {
            $this->expectVersion($record, $data);
            $this->expectRevision($record, $data);
            $existing = $this->approval($record);
            if ($existing) {
                abort_unless($existing->decision === $data['decision'] && $existing->name === $data['name'] &&
                    $existing->method === $data['method'], 409, 'Keputusan sudah tersimpan. Buat revisi estimasi untuk meminta keputusan baru.');
                return ['decision' => $existing->decision, 'revision' => (int) $record->revision];
            }
            $this->unpaid($record);
            abort_unless($record->status === 'Menunggu Persetujuan', 409, 'WO tidak sedang menunggu persetujuan.');
            $this->adjusted($record);
            $total = $this->total($this->lines($record));
            DB::table('approvals')->insert([
                ...array_intersect_key($data, array_flip(['version', 'name', 'method', 'decision'])),
                'work_order_id' => $record->id, 'user_id' => $request->user()->id,
                'total' => $total, 'created_at' => now(),
            ]);
            $revision = $this->commit($request, $record, 'approval', [], ['decision' => null], [
                'decision' => $data['decision'], 'method' => $data['method'], 'total' => $total,
            ]);
            return ['decision' => $data['decision'], 'revision' => $revision];
        });
    }

    public function upload(Request $request, int $work)
    {
        $data = $this->input($request, [
            'kind' => 'required|in:umum,masalah',
            'photo' => 'required|file|max:5120',
        ]);
        $digest = hash_file('sha256', $data['photo']->getPathname());
        abort_unless($digest, 422, 'Foto tidak dapat dibaca.');
        $path = PilotImage::store($data['photo'], 'pilot/wo/'.$work);
        $data['photo'] = $digest;
        $linked = false;
        try {
            return $this->change($request, $work, function ($record) use ($request, $data, $path, &$linked) {
                // The transaction can restart on lock contention. Retain the file only on the committing attempt.
                $linked = false;
                return PilotWorkCommands::run($request, $record->id, 'photo', $data['request_id'] ?? null, $this->payload($data),
                    function () use ($request, $record, $data, $path, &$linked) {
                        $this->expectRevision($record, $data);
                        $this->unpaid($record);
                        abort_unless(in_array($record->status, self::OPEN, true), 409, 'Foto WO sudah ditutup.');
                        abort_if(DB::table('work_photos')->where(['work_order_id' => $record->id, 'kind' => $data['kind']])->exists(),
                            409, 'Foto untuk kategori ini sudah ada.');
                        DB::table('work_photos')->insert(['work_order_id' => $record->id, 'kind' => $data['kind'], 'path' => $path]);
                        $revision = $this->commit($request, $record, 'photo', [], [], ['kind' => $data['kind']]);
                        $linked = true;
                        return ['kind' => $data['kind'], 'revision' => $revision];
                    });
            });
        } catch (\Throwable $error) {
            $linked = false;
            throw $error;
        } finally {
            if (!$linked) {
                Storage::disk('local')->delete($path);
            }
        }
    }

    public function photo(Request $request, int $work, int $photo)
    {
        abort_unless($request->user()->canWork(), 403);
        $row = DB::table('work_photos')->where(['work_order_id' => $work, 'id' => $photo])->first();
        abort_unless($row && Storage::disk('local')->exists($row->path), 404);
        return Storage::disk('local')->response($row->path, null, [
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function issue(Request $request, int $work, PilotInventory $inventory)
    {
        $data = $this->input($request, ['version' => 'required|integer|min:1']);
        return $this->command($request, $work, 'issue', $data, function ($record) use ($data, $request, $inventory) {
            $this->expectVersion($record, $data);
            $this->expectRevision($record, $data);
            $this->unpaid($record);
            abort_unless(in_array($record->status, self::OPEN, true), 409, 'WO tidak dapat dikerjakan.');
            $this->adjusted($record);
            $this->approvedAndPhotographed($record);
            $parts = $this->lines($record)->where('kind', 'part')->keyBy('catalog_id');
            $items = $inventory->lockItems($parts->keys()->all());
            $issued = $this->issued($record->id);
            foreach ($issued as $id => $quantity) {
                abort_if($quantity > ($parts[$id]->quantity ?? 0), 409, 'Jumlah barang aktual melebihi estimasi. Catat pengembalian.');
            }
            $shortages = [];
            $movements = [];
            foreach ($parts as $line) {
                $remaining = (int) $line->quantity - ($issued[$line->catalog_id] ?? 0);
                if ($remaining > $items[$line->catalog_id]->balance) {
                    $shortages[] = $line->name;
                }
            }
            $revision = (int) $record->revision;
            if ($shortages) {
                if ($record->status !== 'Menunggu Barang') {
                    $revision = $this->commit($request, $record, 'issue', ['status' => 'Menunggu Barang']);
                }
                return ['status' => 'Menunggu Barang', 'shortages' => $shortages, 'revision' => $revision];
            }
            foreach ($parts as $line) {
                $item = $items[$line->catalog_id];
                $remaining = (int) $line->quantity - ($issued[$line->catalog_id] ?? 0);
                if ($remaining > 0) {
                    $inventory->move($item, -$remaining, $item->average_cost, [
                        'kind' => 'issue', 'work_order_id' => $record->id, 'user_id' => $request->user()->id,
                        'movement_key' => 'issue:'.$record->id.':'.$record->revision.':'.$line->id,
                    ]);
                    $movements[] = ['catalog_id' => (int) $line->catalog_id, 'quantity' => -$remaining];
                }
            }
            if ($movements || $record->status !== 'Dikerjakan') {
                $revision = $this->commit($request, $record, 'issue', ['status' => 'Dikerjakan'], [], ['movements' => $movements]);
            }
            return ['status' => 'Dikerjakan', 'shortages' => [], 'revision' => $revision];
        });
    }

    public function returnPart(Request $request, int $work, PilotInventory $inventory)
    {
        $data = $this->input($request, [
            'catalog_id' => 'required|integer|min:1', 'quantity' => 'required|integer|min:1|max:100000000',
            'reason' => 'required|string|max:1200', 'request_id' => 'required|uuid', 'revision' => 'required|integer|min:1',
        ]);
        $data['catalog_id'] = (int) $data['catalog_id'];
        $data['quantity'] = (int) $data['quantity'];
        return $this->command($request, $work, 'return', $data, function ($record) use ($data, $request, $inventory) {
            $this->expectRevision($record, $data);
            $this->unpaid($record);
            abort_unless(in_array($record->status, self::OPEN, true), 409, 'Pengembalian memerlukan WO yang masih terbuka.');
            $issued = $this->issued($record->id);
            $id = $data['catalog_id'];
            $before = $issued[$id] ?? 0;
            abort_if($data['quantity'] > $before, 409, 'Jumlah pengembalian melebihi barang yang masih keluar.');
            $item = $inventory->lockItems([$id])->get($id);
            $this->restorePart($record, $item, $data['quantity'], $data['reason'], $request, $inventory);
            $revision = $this->commit($request, $record, 'return', [
                'estimate_adjustment_required' => true, 'requires_revision' => true,
            ], ['catalog_id' => $id, 'issued_quantity' => $before], [
                'catalog_id' => $id, 'issued_quantity' => $before - $data['quantity'], 'returned_quantity' => $data['quantity'],
            ], $data['reason']);
            return ['status' => $record->status, 'revision' => $revision];
        });
    }

    public function finish(Request $request, int $work)
    {
        $data = $this->input($request, ['version' => 'required|integer|min:1', 'actual_confirmed' => 'required|accepted']);
        $data['actual_confirmed'] = true;
        return $this->command($request, $work, 'finish', $data, function ($record) use ($data, $request) {
            $this->expectVersion($record, $data);
            $this->expectRevision($record, $data);
            $this->unpaid($record);
            abort_unless(in_array($record->status, ['Dikerjakan', 'Siap Diambil'], true), 409, 'Konfirmasi pengerjaan terlebih dahulu.');
            $this->actualMatches($record);
            $revision = $record->status === 'Siap Diambil' ? (int) $record->revision
                : $this->commit($request, $record, 'finish', ['status' => 'Siap Diambil']);
            return ['status' => 'Siap Diambil', 'revision' => $revision];
        });
    }

    public function reopen(Request $request, int $work)
    {
        abort_unless($request->user()->role === 'owner', 403);
        $data = $this->input($request, ['revision' => 'required|integer|min:1', 'reason' => 'required|string|max:1200']);
        return $this->command($request, $work, 'reopen', $data, function ($record) use ($request, $data) {
            $this->expectRevision($record, $data);
            $this->unpaid($record);
            abort_unless($record->status === 'Siap Diambil', 409, 'Hanya WO Siap Diambil yang belum lunas dapat dibuka kembali.');
            $revision = $this->commit($request, $record, 'reopen', [
                'status' => 'Dikerjakan', 'requires_revision' => true,
            ], [], [], $data['reason']);
            return ['status' => 'Dikerjakan', 'revision' => $revision];
        }, $data['revision']);
    }

    public function pay(Request $request, int $work)
    {
        $data = $this->input($request, [
            'version' => 'required|integer|min:1', 'method' => 'required|in:tunai,transfer',
            'received' => 'required|integer|min:0|max:50000000000000',
            'reference' => ['nullable', Rule::requiredIf($request->input('method') === 'transfer'), 'string', 'max:80'],
        ]);
        $reference = $data['method'] === 'transfer' ? $data['reference'] : null;
        $data['reference'] = PilotTransferReference::key($reference);
        $data['received'] = (int) $data['received'];
        if ($data['method'] === 'transfer' && $data['reference'] === null) {
            throw ValidationException::withMessages(['reference' => 'Isi referensi transfer bank.']);
        }
        return $this->command($request, $work, 'pay', $data, function ($record) use ($data, $request, $reference) {
            $this->expectVersion($record, $data);
            $invoice = $this->invoice($record);
            if ($invoice) {
                abort_unless($invoice->method === $data['method'] && (int) $invoice->received === $data['received'] &&
                    ($invoice->method === 'tunai' || PilotTransferReference::key($invoice->reference) === $data['reference']),
                    409, 'Pembayaran sudah tercatat dengan isi berbeda.');
                return ['number' => $invoice->number, 'revision' => (int) $record->revision];
            }
            $this->expectRevision($record, $data);
            abort_unless($record->status === 'Siap Diambil', 409, 'WO belum siap dibayar.');
            $this->actualMatches($record);
            $total = $this->total($this->lines($record));
            if ($data['received'] < $total || ($data['method'] === 'transfer' && $data['received'] !== $total)) {
                throw ValidationException::withMessages(['received' => 'Nominal pembayaran tidak cocok dengan tagihan.']);
            }
            if ($data['method'] === 'transfer') {
                // A unique registry serializes the same normalized reference even across different WOs.
                try {
                    DB::table('work_transfer_references')->insert(['reference_key' => $data['reference'], 'work_order_id' => $record->id]);
                } catch (UniqueConstraintViolationException) {
                    abort(409, 'Referensi transfer sudah digunakan pada nota lain. Periksa bukti pembayaran.');
                }
            }
            $at = now();
            $number = PilotNumbers::next('SRV', $at);
            DB::table('invoices')->insert([
                'work_order_id' => $record->id, 'paid_by' => $request->user()->id,
                'method' => $data['method'], 'reference' => $reference, 'received' => $data['received'],
                'total' => $total, 'number' => $number, 'paid_at' => $at,
            ]);
            $revision = $this->commit($request, $record, 'pay', [], ['paid' => false], [
                'paid' => true, 'invoice_number' => $number, 'total' => $total, 'received' => $data['received'], 'method' => $data['method'],
            ]);
            return ['number' => $number, 'revision' => $revision];
        });
    }

    public function handover(Request $request, int $work)
    {
        $data = $this->input($request, []);
        return $this->command($request, $work, 'handover', $data, function ($record) use ($request, $data) {
            $revision = (int) $record->revision;
            if ($record->status !== 'Selesai') {
                $this->expectRevision($record, $data);
                abort_unless($record->status === 'Siap Diambil' && $this->invoice($record), 409, 'WO harus lunas sebelum serah terima.');
                $revision = $this->commit($request, $record, 'handover', ['status' => 'Selesai', 'handed_over_at' => now()]);
            }
            return ['status' => 'Selesai', 'revision' => $revision];
        });
    }

    public function cancel(Request $request, int $work, PilotInventory $inventory)
    {
        $data = $this->input($request, [
            'reason' => 'required|string|max:1200', 'returned' => 'sometimes|boolean', 'revision' => 'required|integer|min:1',
        ]);
        $data['returned'] = (bool) ($data['returned'] ?? false);
        return $this->command($request, $work, 'cancel', $data, function ($record) use ($data, $request, $inventory) {
            $this->expectRevision($record, $data);
            $this->unpaid($record);
            abort_unless(in_array($record->status, [...self::OPEN, 'Siap Diambil'], true), 409, 'WO tidak dapat dibatalkan pada status ini.');
            if ($record->status === 'Siap Diambil') {
                abort_unless($request->user()->role === 'owner', 403, 'Hanya Owner dapat membatalkan WO Siap Diambil.');
            }
            $issued = $this->issued($record->id);
            if ($issued->isNotEmpty()) {
                abort_unless($request->user()->role === 'owner', 403, 'Hanya Owner dapat membatalkan WO dengan barang yang masih keluar.');
                abort_unless($data['returned'], 409, 'Owner perlu mengonfirmasi pengembalian semua barang yang masih keluar.');
                $items = $inventory->lockItems($issued->keys()->all());
                foreach ($items as $id => $item) {
                    $this->restorePart($record, $item, $issued[$id], $data['reason'], $request, $inventory);
                }
            }
            $revision = $this->commit($request, $record, 'cancel', [
                'status' => 'Dibatalkan', 'cancel_reason' => $data['reason'], 'cancelled_at' => now(),
                'estimate_adjustment_required' => false,
            ], ['issued' => $this->auditIssued($issued)], ['returned' => $this->auditIssued($issued)], $data['reason']);
            return ['status' => 'Dibatalkan', 'revision' => $revision];
        }, $data['revision']);
    }

    private function workQuery()
    {
        return DB::table('work_orders')
            ->join('vehicles', 'vehicles.id', '=', 'work_orders.vehicle_id')
            ->join('customers', 'customers.id', '=', 'vehicles.customer_id')
            ->leftJoin('bookings as linked_booking', 'linked_booking.id', '=', 'work_orders.booking_id')
            ->leftJoin('approvals as current_approval', function ($join) {
                $join->on('current_approval.work_order_id', '=', 'work_orders.id')->on('current_approval.version', '=', 'work_orders.version');
            });
    }

    private function sameCreation(object $existing, array $input, int $actor): int
    {
        abort_unless((int) $existing->opened_by === $actor && (int) $existing->vehicle_id === (int) $input['vehicle_id'] &&
            $existing->complaint === $input['complaint'], 409, 'Referensi permintaan telah dipakai.');
        return (int) $existing->id;
    }

    private function input(Request $request, array $rules): array
    {
        abort_unless($request->user()->canWork(), 403);
        $data = $request->validate([...['revision' => 'sometimes|integer|min:1', 'request_id' => 'sometimes|uuid'], ...$rules]);
        foreach (['version', 'revision'] as $field) {
            if (isset($data[$field])) {
                $data[$field] = (int) $data[$field];
            }
        }
        return $data;
    }

    private function payload(array $data): array
    {
        unset($data['request_id']);
        return $data;
    }

    private function command(Request $request, int $work, string $action, array $data, callable $apply, ?int $fallbackKey = null): array
    {
        return $this->change($request, $work, fn ($record) => PilotWorkCommands::run(
            $request, $work, $action, $data['request_id'] ?? $fallbackKey, $this->payload($data), fn () => $apply($record)
        ));
    }

    private function change(Request $request, int $work, callable $action): array
    {
        abort_unless($request->user()->canWork(), 403);
        return DB::transaction(function () use ($work, $action) {
            $record = DB::table('work_orders')->where('id', $work)->lockForUpdate()->first();
            abort_unless($record, 404);
            return $action($record);
        }, 3);
    }

    private function commit(Request $request, object $record, string $action, array $changes, array $before = [], array $after = [], ?string $reason = null): int
    {
        $changes['revision'] = (int) $record->revision + 1;
        DB::table('work_orders')->where('id', $record->id)->update($changes);
        $state = $this->state($record);
        $next = array_intersect_key($changes, $state) + $state;
        $next['estimate_adjustment_required'] = (bool) $next['estimate_adjustment_required'];
        PilotAudit::record($request, $action, 'workshop', $record->id, $state + $before, $next + $after, $reason);
        return $changes['revision'];
    }

    private function state(object $record): array
    {
        return ['number' => $record->number, 'status' => $record->status, 'version' => (int) $record->version,
            'revision' => (int) $record->revision, 'estimate_adjustment_required' => (bool) $record->estimate_adjustment_required];
    }

    private function withQueueCode(object $row): object
    {
        $queue = $row->queue_number ?? null;
        $row->queue_code = $queue === null ? null : sprintf('A-%03d', (int) $queue);
        unset($row->queue_number);

        return $row;
    }

    private function auditLines(Collection $lines): array
    {
        return $lines->map(fn ($line) => array_intersect_key((array) $line, array_flip(['catalog_id', 'kind', 'price', 'quantity'])))->all();
    }

    private function auditIssued(Collection $issued): array
    {
        return $issued->map(fn (int $quantity, int $id) => ['catalog_id' => $id, 'quantity' => $quantity])->values()->all();
    }

    private function expectVersion(object $record, array $data): void
    {
        abort_unless((int) $record->version === $data['version'], 409, 'Estimasi telah berubah. Muat ulang WO sebelum melanjutkan.');
    }

    private function expectRevision(object $record, array $data): void
    {
        // Version-only calls remain compatible until a physical return or an Owner reopening.
        // For a corrected WO the old estimate token alone cannot authorize any further write.
        if (isset($data['revision']) || $record->requires_revision) {
            abort_unless((int) $record->revision === ($data['revision'] ?? null), 409, 'WO telah berubah. Muat ulang WO sebelum melanjutkan.');
        }
    }

    private function invoice(object $record): ?object
    {
        return DB::table('invoices')->where('work_order_id', $record->id)->first();
    }

    private function unpaid(object $record): void
    {
        abort_if($this->invoice($record), 409, 'WO sudah lunas dan tidak dapat diubah.');
    }

    private function approval(object $record): ?object
    {
        return DB::table('approvals')->where(['work_order_id' => $record->id, 'version' => $record->version])->first();
    }

    private function adjusted(object $record): void
    {
        abort_if($record->estimate_adjustment_required, 409, 'Simpan revisi estimasi setelah pengembalian barang sebelum melanjutkan.');
    }

    private function approvedAndPhotographed(object $record): void
    {
        abort_unless($this->approval($record)?->decision === 'disetujui', 409, 'Estimasi ini belum disetujui.');
        abort_unless(DB::table('work_photos')->where('work_order_id', $record->id)->whereIn('kind', ['umum', 'masalah'])->count() === 2,
            409, 'Lengkapi dua foto kondisi.');
    }

    private function actualMatches(object $record): void
    {
        $this->adjusted($record);
        $this->approvedAndPhotographed($record);
        $parts = $this->lines($record)->where('kind', 'part')->pluck('quantity', 'catalog_id')->map(fn ($quantity) => (int) $quantity);
        $issued = $this->issued($record->id);
        abort_unless($parts->all() == $issued->all(), 409, 'Jumlah barang aktual belum sesuai estimasi terakhir.');
    }

    private function lines(object $record): Collection
    {
        return DB::table('work_lines')->where(['work_order_id' => $record->id, 'version' => $record->version])->orderBy('id')->get();
    }

    private function total(Collection $lines): int
    {
        // Rupiah prices and quantities are bounded integers. The maximum 50 × 10,000 × 100,000,000 fits in int64.
        return $lines->sum(fn ($line) => (int) data_get($line, 'price') * (int) data_get($line, 'quantity'));
    }

    private function issued(int $work): Collection
    {
        $issued = DB::table('stock_movements')->where('work_order_id', $work)->whereIn('kind', ['issue', 'return'])
            ->selectRaw('catalog_id, -SUM(quantity) AS quantity')->groupBy('catalog_id')->get()
            ->mapWithKeys(fn ($line) => [(int) $line->catalog_id => (int) $line->quantity])->filter(fn ($quantity) => $quantity !== 0);
        abort_if($issued->contains(fn (int $quantity) => $quantity < 0), 409, 'Histori stok WO perlu direkonsiliasi oleh Owner.');
        return $issued;
    }

    private function restorePart(object $record, object $item, int $quantity, string $reason, Request $request, PilotInventory $inventory): void
    {
        $scope = ['work_order_id' => $record->id, 'catalog_id' => $item->id];
        $lots = DB::table('stock_movements')->where($scope + ['kind' => 'issue'])->orderBy('id')->get(['id', 'quantity', 'unit_cost']);
        $returns = DB::table('stock_movements')->where($scope + ['kind' => 'return']);
        abort_if((clone $returns)->whereNull('reverses_movement_id')->exists(), 409, 'Histori pengembalian lama perlu direkonsiliasi oleh Owner.');
        $returned = $returns->selectRaw('reverses_movement_id, SUM(quantity) as quantity')->groupBy('reverses_movement_id')->pluck('quantity', 'reverses_movement_id');
        $remaining = $quantity;
        $allocations = [];
        $value = BigDecimal::zero();
        // Deterministic FIFO across historical issues; each reversal references its original movement.
        foreach ($lots as $lot) {
            $available = -(int) $lot->quantity - (int) ($returned[$lot->id] ?? 0);
            abort_if($available < 0, 409, 'Histori pengembalian WO perlu direkonsiliasi oleh Owner.');
            $take = min($available, $remaining);
            if ($take > 0) {
                $allocations[] = [$lot, $take];
                $value = $value->plus(BigDecimal::of($lot->unit_cost)->multipliedBy($take));
                $remaining -= $take;
            }
        }
        abort_if($remaining !== 0, 409, 'Jumlah pengembalian melebihi barang yang masih keluar.');
        // Round WAC once for the entire inbound quantity, not once per historical issue lot.
        $average = $inventory->inboundCost($item, $quantity, $value);
        foreach ($allocations as [$lot, $take]) {
            $inventory->move($item, $take, $lot->unit_cost, [
                'kind' => 'return', 'work_order_id' => $record->id, 'user_id' => $request->user()->id,
                'reverses_movement_id' => $lot->id, 'reason' => $reason,
                'movement_key' => 'return:'.$record->id.':'.$record->revision.':'.$lot->id,
            ], $average);
        }
    }
}
