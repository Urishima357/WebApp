<?php

namespace App\Modules\Purchasing;

use App\Modules\Audit\PilotAudit;
use App\Modules\Inventory\PilotInventory;
use App\Support\PilotNumbers;
use App\Support\PilotPage;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class PilotReceipts
{
    public function index(Request $request): array
    {
        $this->authorize($request);
        $data = $request->validate([
            'page' => 'sometimes|integer|min:1',
            'per_page' => 'sometimes|integer|min:1|max:100',
            'q' => 'nullable|string|max:100',
            'status' => ['nullable', Rule::in(['draft', 'final', 'cancelled'])],
        ]);
        $query = $this->receiptQuery()->latest('r.id');
        match ($data['status'] ?? null) {
            'draft' => $query->whereNull('r.finalized_at')->whereNull('r.cancelled_at'),
            'final' => $query->whereNotNull('r.finalized_at'),
            'cancelled' => $query->whereNotNull('r.cancelled_at'),
            default => null,
        };
        if (isset($data['q']) && ($term = Str::trim($data['q'])) !== '') {
            $like = '%'.str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $term).'%';
            $query->where(fn (Builder $find) => $find->whereRaw("r.reference LIKE ? ESCAPE '!'", [$like])
                ->orWhereRaw("r.number LIKE ? ESCAPE '!'", [$like])
                ->orWhereRaw("s.name LIKE ? ESCAPE '!'", [$like]));
        }
        $columns = ['r.id', 'r.number', 'r.reference', 'r.revision', 'r.finalized_at', 'r.cancelled_at', 's.name as supplier'];

        return DB::transaction(function () use ($query, $columns, $data) {
            if (!isset($data['page'])) {
                return $query->limit(100)->get($columns)->map($this->listRow(...))->all();
            }
            $page = PilotPage::get($query, $columns, (int) $data['page'], (int) ($data['per_page'] ?? 20));
            $page['data'] = array_map($this->listRow(...), $page['data']);

            return $page;
        });
    }

    public function show(Request $request, int $receipt): array
    {
        $this->authorize($request);

        return DB::transaction(function () use ($request, $receipt) {
            // Mutations take an exclusive lock on this header before touching its lines.
            $record = $this->receiptQuery()->where('r.id', $receipt)->sharedLock()
                ->first(['r.*', 's.name as supplier']);
            abort_unless($record !== null, 404, 'Penerimaan tidak ditemukan.');
            $canEdit = $this->canEdit($request, $record);
            $canSeeCost = $request->user()->role === 'owner' || $canEdit;
            $columns = ['receipt_lines.catalog_id', 'catalog.name', 'receipt_lines.quantity', 'receipt_lines.units_per_package'];
            if ($canSeeCost) {
                $columns[] = 'receipt_lines.package_cost';
            }
            $lines = $this->lines($receipt)->join('catalog', 'catalog.id', '=', 'receipt_lines.catalog_id')
                ->orderBy('receipt_lines.catalog_id')->get($columns);

            return $this->listRow($record) + [
                'supplier_id' => (int) $record->supplier_id,
                'can_edit' => $canEdit,
                'can_finalize' => $record->finalized_at === null && $record->cancelled_at === null,
                'can_cancel' => $record->finalized_at === null && $record->cancelled_at === null,
                'cancel_reason' => $record->cancel_reason,
                'lines' => $lines->map(fn ($line) => [
                    'catalog_id' => (int) $line->catalog_id,
                    'name' => $line->name,
                    'quantity' => (int) $line->quantity,
                    'units_per_package' => (int) $line->units_per_package,
                    'package_cost' => $canSeeCost ? (int) $line->package_cost : null,
                ])->all(),
            ];
        });
    }

    public function store(Request $request): JsonResponse
    {
        $this->authorize($request);
        $data = $this->draftInput($request, ['request_id' => 'required|uuid']);
        $requestId = strtolower($data['request_id']);
        $actor = (int) $request->user()->id;
        $supplier = (int) $data['supplier_id'];
        $reference = Str::trim($data['reference']);
        $lines = ReceiptDraft::lines($data['lines']);
        $key = ReceiptDraft::referenceKey($reference);
        $digest = ReceiptDraft::digest($supplier, $reference, $lines);

        try {
            $result = DB::transaction(function () use ($request, $requestId, $actor, $supplier, $reference, $key, $digest, $lines) {
                DB::table('users')->where('id', $actor)->lockForUpdate()->first(['id']);
                $existing = DB::table('receipts')->where('request_id', $requestId)->first();
                if ($existing) {
                    return $this->createdReceipt($existing, $actor, $digest);
                }
                $this->checkReference($supplier, $key);
                $at = now();
                $number = PilotNumbers::next('GR', $at);
                $id = DB::table('receipts')->insertGetId([
                    'number' => $number,
                    'request_id' => $requestId,
                    'request_digest' => $digest,
                    'supplier_id' => $supplier,
                    'reference' => $reference,
                    'reference_key' => $key,
                    'active_reference_key' => $key,
                    'user_id' => $actor,
                    'created_at' => $at,
                ]);
                DB::table('receipt_lines')->insert(array_map(fn (array $line) => $line + ['receipt_id' => $id], $lines));
                $result = ['id' => $id, 'revision' => 1, 'number' => $number];
                PilotAudit::record($request, 'receipt.create', 'purchasing', $id, [], $result + [
                    'status' => 'draft', 'supplier_id' => $supplier, 'lines' => $lines,
                ]);

                return $result;
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            // Two actors can race using the same request UUID or the same supplier reference.
            $existing = DB::table('receipts')->where('request_id', $requestId)->first();
            if ($existing) {
                $result = $this->createdReceipt($existing, $actor, $digest);
            } else {
                $this->handleReferenceViolation($error);
            }
        }

        return response()->json($result, 201);
    }

    public function update(Request $request, int $receipt): array
    {
        $this->authorize($request);
        $data = $this->draftInput($request, ['revision' => 'required|integer|min:1']);
        $revision = (int) $data['revision'];
        $supplier = (int) $data['supplier_id'];
        $reference = Str::trim($data['reference']);
        $lines = ReceiptDraft::lines($data['lines']);
        $key = ReceiptDraft::referenceKey($reference);

        try {
            return DB::transaction(function () use ($request, $receipt, $revision, $supplier, $reference, $key, $lines) {
                $record = $this->lockReceipt($receipt);
                $this->checkDraft($record, $revision);
                abort_unless($this->canEdit($request, $record), 403, 'Hanya Owner atau pembuat draf yang boleh mengubah penerimaan ini.');
                $beforeLines = ReceiptDraft::lines($this->lines($receipt)->get());
                $before = $this->state($record);
                if ((int) $record->supplier_id === $supplier && $record->reference === $reference && $beforeLines === $lines) {
                    return $before;
                }
                $changes = ['supplier_id' => $supplier, 'reference' => $reference, 'revision' => $revision + 1];
                if ((int) $record->supplier_id !== $supplier || $record->reference_key !== $key) {
                    $this->checkReference($supplier, $key, $receipt);
                    $changes += ['reference_key' => $key, 'active_reference_key' => $key];
                }
                DB::table('receipts')->where('id', $receipt)->update($changes);
                // The app's DB account has no DELETE grant. Keep removed lines inactive.
                $this->lines($receipt)->whereNotIn('catalog_id', array_column($lines, 'catalog_id'))->update(['active' => false]);
                DB::table('receipt_lines')->upsert(
                    array_map(fn (array $line) => $line + ['receipt_id' => $receipt, 'active' => true], $lines),
                    ['receipt_id', 'catalog_id'],
                    ['quantity', 'units_per_package', 'package_cost', 'active'],
                );
                $after = array_replace($before, ['revision' => $revision + 1]);
                $auditBefore = $before + ['supplier_id' => (int) $record->supplier_id, 'lines' => $beforeLines];
                PilotAudit::record($request, 'receipt.update', 'purchasing', $receipt, $auditBefore, $after + [
                    'supplier_id' => $supplier, 'lines' => $lines, 'reference_changed' => $record->reference !== $reference,
                ]);

                return $after;
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            $this->handleReferenceViolation($error);
        }
    }

    public function cancel(Request $request, int $receipt): array
    {
        $this->authorize($request);
        $data = $request->validate([
            'revision' => 'required|integer|min:1',
            'reason' => 'required|string|max:1200',
        ]);
        $revision = (int) $data['revision'];
        $reason = Str::trim($data['reason']);

        return DB::transaction(function () use ($request, $receipt, $revision, $reason) {
            $record = $this->lockReceipt($receipt);
            $actor = (int) $request->user()->id;
            if ($record->cancelled_at !== null && $this->isRetry($record, $revision, $actor, 'cancelled_by') && $record->cancel_reason === $reason) {
                return $this->state($record);
            }
            $this->checkDraft($record, $revision);
            DB::table('receipts')->where('id', $receipt)->update([
                'revision' => $revision + 1,
                'cancelled_at' => now(),
                'cancelled_by' => $actor,
                'cancel_reason' => $reason,
                'active_reference_key' => null,
            ]);
            $before = $this->state($record);
            $after = array_replace($before, ['status' => 'cancelled', 'revision' => $revision + 1]);
            PilotAudit::record($request, 'receipt.cancel', 'purchasing', $receipt, $before, $after, $reason);

            return $after;
        }, 3);
    }

    public function finalize(Request $request, int $receipt, PilotInventory $inventory): array
    {
        $this->authorize($request);
        $data = $request->validate(['revision' => 'required|integer|min:1']);
        $revision = (int) $data['revision'];

        return DB::transaction(function () use ($request, $receipt, $inventory, $revision) {
            $record = $this->lockReceipt($receipt);
            $actor = (int) $request->user()->id;
            if ($record->finalized_at !== null && $this->isRetry($record, $revision, $actor, 'finalized_by')) {
                return $this->state($record);
            }
            $this->checkDraft($record, $revision);
            // Imported duplicates are kept for history but must be resolved before finalizing a draft.
            $this->checkReference((int) $record->supplier_id, $record->reference_key, $receipt);
            $lines = $this->lines($receipt)->orderBy('catalog_id')->get();
            abort_if($lines->isEmpty(), 409, 'Tambahkan barang ke draf sebelum finalisasi.');
            $items = $inventory->lockItems($lines->pluck('catalog_id')->all());
            foreach ($lines as $line) {
                $item = $items->get($line->catalog_id);
                abort_unless($item && $item->kind === 'part', 409, 'Barang pada draf tidak ditemukan di persediaan.');
                $quantity = (int) $line->quantity * (int) $line->units_per_package;
                $cost = (int) $line->package_cost * (int) $line->quantity;
                $inventory->move($item, $quantity, $inventory->unitCost((int) $line->package_cost, (int) $line->units_per_package), [
                    'kind' => 'receive',
                    'receipt_id' => $receipt,
                    'user_id' => $actor,
                    'movement_key' => 'receive:'.$line->id,
                ], $inventory->inboundCost($item, $quantity, $cost));
            }
            DB::table('receipts')->where('id', $receipt)->update([
                'revision' => $revision + 1,
                'finalized_at' => now(),
                'finalized_by' => $actor,
            ]);
            $before = $this->state($record);
            $after = array_replace($before, ['status' => 'final', 'revision' => $revision + 1]);
            PilotAudit::record($request, 'receipt.finalize', 'purchasing', $receipt, $before, $after + [
                'supplier_id' => (int) $record->supplier_id, 'lines' => ReceiptDraft::lines($lines),
            ]);

            return $after;
        }, 3);
    }

    private function authorize(Request $request): void
    {
        abort_unless($request->user()->canReceive(), 403, 'Akun ini tidak memiliki akses penerimaan.');
    }

    private function draftInput(Request $request, array $extraRules): array
    {
        return $request->validate($extraRules + [
            'supplier_id' => 'bail|required|integer|exists:suppliers,id',
            'reference' => 'required|string|max:80',
            'lines' => 'required|array|list|min:1|max:50',
            'lines.*' => 'required|array:catalog_id,quantity,units_per_package,package_cost',
            'lines.*.catalog_id' => ['bail', 'required', 'integer', 'distinct', Rule::exists('catalog', 'id')->where('kind', 'part')],
            'lines.*.quantity' => 'required|integer|min:1|max:10000',
            'lines.*.units_per_package' => 'required|integer|min:1|max:10000',
            'lines.*.package_cost' => 'required|integer|min:0|max:100000000',
        ], ['lines.list' => 'Periksa kembali urutan baris rincian.']);
    }

    private function receiptQuery(): Builder
    {
        return DB::table('receipts as r')->join('suppliers as s', 's.id', '=', 'r.supplier_id');
    }

    private function lines(int $receipt): Builder
    {
        return DB::table('receipt_lines')->where('receipt_lines.receipt_id', $receipt)->where('receipt_lines.active', true);
    }

    private function lockReceipt(int $receipt): object
    {
        $record = DB::table('receipts')->where('id', $receipt)->lockForUpdate()->first();
        abort_unless($record !== null, 404, 'Penerimaan tidak ditemukan.');

        return $record;
    }

    private function state(object $record): array
    {
        return [
            'id' => (int) $record->id,
            'number' => $record->number,
            'revision' => (int) $record->revision,
            'status' => $record->cancelled_at !== null ? 'cancelled' : ($record->finalized_at !== null ? 'final' : 'draft'),
        ];
    }

    private function listRow(object $record): array
    {
        return $this->state($record) + [
            'reference' => $record->reference,
            'supplier' => $record->supplier,
            'finalized_at' => $record->finalized_at,
            'cancelled_at' => $record->cancelled_at,
        ];
    }

    private function canEdit(Request $request, object $record): bool
    {
        return $record->finalized_at === null && $record->cancelled_at === null
            && ($request->user()->role === 'owner' || (int) $record->user_id === (int) $request->user()->id);
    }

    private function checkDraft(object $record, int $revision): void
    {
        abort_unless((int) $record->revision === $revision, 409, 'Revisi penerimaan berubah. Muat ulang sebelum melanjutkan.');
        abort_if($record->finalized_at !== null, 409, 'Penerimaan final tidak bisa diubah atau dibatalkan langsung.');
        abort_if($record->cancelled_at !== null, 409, 'Penerimaan ini sudah dibatalkan.');
    }

    private function isRetry(object $record, int $revision, int $actor, string $actorColumn): bool
    {
        return (int) $record->revision - 1 === $revision && (int) $record->$actorColumn === $actor;
    }

    private function createdReceipt(object $record, int $actor, string $digest): array
    {
        abort_unless((int) $record->user_id === $actor && $record->request_digest === $digest, 409, 'Referensi permintaan telah dipakai untuk draf berbeda.');

        return ['id' => (int) $record->id, 'revision' => 1, 'number' => $record->number];
    }

    private function checkReference(int $supplier, string $key, ?int $except = null): void
    {
        $match = DB::table('receipts')->where('supplier_id', $supplier)->where('reference_key', $key)->whereNull('cancelled_at');
        if ($except !== null) {
            $match->where('id', '<>', $except);
        }
        abort_if($match->exists(), 409, 'Referensi ini sudah tercatat untuk pemasok yang sama. Gunakan referensi berbeda atau batalkan draf duplikat.');
    }

    private function handleReferenceViolation(UniqueConstraintViolationException $error): never
    {
        abort_if($error->index === 'receipts_active_reference_unique' || in_array('active_reference_key', $error->columns, true),
            409, 'Referensi ini sudah tercatat untuk pemasok yang sama. Gunakan referensi berbeda atau batalkan draf duplikat.');
        throw $error;
    }
}
