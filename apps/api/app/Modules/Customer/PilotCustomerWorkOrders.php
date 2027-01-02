<?php

namespace App\Modules\Customer;

use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Relasi WO ↔ akun pelanggan memakai relasi yang sudah ada:
 * work_orders.vehicle_id -> vehicles.id, vehicles.customer_id -> customers.id,
 * customer_accounts.customer_id -> customers.id.
 * Tidak ada kolom/tabel relasi baru supaya tidak ada data ganda.
 */
class PilotCustomerWorkOrders
{
    private const STATUS_LABELS = [
        'Draft' => ['received', 'Menunggu Pemeriksaan'],
        'Inspeksi' => ['inspecting', 'Sedang Diperiksa'],
        'Menunggu Persetujuan' => ['waiting_approval', 'Menunggu Persetujuan Estimasi'],
        'Menunggu Barang' => ['waiting_parts', 'Menunggu Suku Cadang'],
        'Dikerjakan' => ['in_progress', 'Sedang Dikerjakan'],
        'Siap Diambil' => ['ready', 'Siap Diambil'],
        'Selesai' => ['completed', 'Selesai'],
        'Dibatalkan' => ['cancelled', 'Dibatalkan'],
    ];

    public function ownedQuery(int $customerId): Builder
    {
        return DB::table('work_orders as w')
            ->join('vehicles as v', 'v.id', '=', 'w.vehicle_id')
            ->leftJoin('bookings as bk', 'bk.id', '=', 'w.booking_id')
            ->where('v.customer_id', $customerId);
    }

    public function findOwned(int $customerId, int $work): ?object
    {
        return $this->ownedQuery($customerId)
            ->where('w.id', $work)
            ->first([
                'w.id', 'w.number', 'w.status', 'w.version', 'w.revision',
                'w.complaint', 'w.inspection', 'w.mechanic', 'w.opened_at',
                'w.handed_over_at', 'w.cancelled_at', 'w.cancel_reason',
                'w.estimate_adjustment_required',
                'v.plate', 'v.model', 'v.year as vehicle_year',
                'bk.booking_number', 'bk.queue_number',
            ]);
    }

    public function index(Request $request): JsonResponse
    {
        $customerId = PilotCustomerLink::ensureCustomerId((int) $request->user()->id);
        $rows = $this->ownedQuery($customerId)
            ->leftJoin('approvals as a', function ($join) {
                $join->on('a.work_order_id', '=', 'w.id')->on('a.version', '=', 'w.version');
            })
            ->where('w.status', '!=', 'Draft')
            ->orderByDesc('w.id')
            ->limit(100)
            ->get([
                'w.id', 'w.number', 'w.status', 'w.version', 'w.complaint', 'w.opened_at',
                'w.handed_over_at', 'w.cancelled_at', 'w.cancel_reason', 'w.estimate_adjustment_required',
                'bk.booking_number', 'bk.queue_number',
                'a.decision as approval_decision', 'a.total as approval_total',
                'v.plate', 'v.model', 'v.year as vehicle_year',
            ]);
        $ids = $rows->pluck('id')->map(fn ($id) => (int) $id)->all();
        $totals = $ids === [] ? collect() : DB::table('work_lines as l')
            ->join('work_orders as w', 'w.id', '=', 'l.work_order_id')
            ->whereIn('l.work_order_id', $ids)
            ->whereColumn('l.version', 'w.version')
            ->selectRaw('l.work_order_id, SUM(l.price * l.quantity) as total')
            ->groupBy('l.work_order_id')
            ->pluck('total', 'work_order_id');

        return response()->json([
            'data' => $rows->map(fn ($row) => $this->summary($row, $totals->get($row->id)))->all(),
        ]);
    }

    public function approval(Request $request, int $work): JsonResponse
    {
        $data = $request->validate([
            'version' => ['required', 'integer', 'min:1'],
            'decision' => ['required', 'in:disetujui,ditolak'],
        ], [
            'version.required' => 'Versi estimasi wajib disertakan.',
            'decision.required' => 'Pilih setuju atau tolak estimasi.',
            'decision.in' => 'Keputusan tidak valid.',
        ]);

        $account = $request->user();
        $customerId = PilotCustomerLink::ensureCustomerId((int) $account->id);
        $result = DB::transaction(function () use ($customerId, $work, $data, $account) {
            $row = $this->ownedQuery($customerId)
                ->where('w.id', $work)
                ->lockForUpdate()
                ->first(['w.id', 'w.status', 'w.version', 'w.estimate_adjustment_required']);
            abort_if(!$row || $row->status === 'Draft', 404, 'Work order tidak ditemukan.');
            abort_unless($row->status === 'Menunggu Persetujuan', 409, 'Work order tidak sedang menunggu persetujuan.');
            abort_unless((int) $row->version === (int) $data['version'], 409, 'Estimasi telah berubah. Muat ulang work order.');
            abort_if((bool) $row->estimate_adjustment_required, 409, 'Estimasi sedang direvisi. Tunggu pembaruan dari bengkel.');

            $existing = DB::table('approvals')
                ->where(['work_order_id' => $row->id, 'version' => $row->version])
                ->first(['id', 'decision']);
            if ($existing) {
                if ($existing->decision === $data['decision']) {
                    return ['decision' => $existing->decision, 'version' => (int) $row->version, 'already' => true];
                }
                abort(409, 'Keputusan estimasi sudah tercatat.');
            }

            $lines = DB::table('work_lines')
                ->where(['work_order_id' => $row->id, 'version' => $row->version])
                ->get(['price', 'quantity']);
            abort_if($lines->isEmpty(), 409, 'Estimasi belum tersedia.');
            $total = $lines->sum(fn ($line) => (int) $line->price * (int) $line->quantity);

            DB::table('approvals')->insert([
                'work_order_id' => $row->id,
                'user_id' => null,
                'customer_account_id' => (int) $account->id,
                'version' => (int) $row->version,
                'decision' => $data['decision'],
                'name' => $account->name,
                'method' => 'aplikasi',
                'total' => $total,
                'created_at' => now(),
            ]);

            return ['decision' => $data['decision'], 'version' => (int) $row->version, 'already' => false];
        }, 3);

        return response()->json([
            'message' => $result['decision'] === 'disetujui' ? 'Estimasi disetujui.' : 'Estimasi ditolak.',
            'decision' => $result['decision'],
            'version' => $result['version'],
        ]);
    }

    public function show(Request $request, int $work): JsonResponse
    {
        $customerId = PilotCustomerLink::ensureCustomerId((int) $request->user()->id);
        $row = $this->findOwned($customerId, $work);
        abort_if(!$row || $row->status === 'Draft', 404, 'Work order tidak ditemukan.');

        $approval = DB::table('approvals')
            ->where(['work_order_id' => $row->id, 'version' => $row->version])
            ->first(['decision', 'total', 'created_at']);
        $lines = $row->version > 0
            ? DB::table('work_lines')
                ->where(['work_order_id' => $row->id, 'version' => $row->version])
                ->orderBy('id')
                ->get(['id', 'name', 'kind', 'quantity', 'price'])
            : collect();

        $estimate = $lines->isEmpty() ? null : [
            'version' => (int) $row->version,
            'total' => $lines->sum(fn ($line) => (int) $line->price * (int) $line->quantity),
            'lines' => $lines->map(fn ($line) => [
                'id' => (int) $line->id,
                'name' => $line->name,
                'kind' => $line->kind,
                'quantity' => (int) $line->quantity,
                'price' => (int) $line->price,
                'subtotal' => (int) $line->price * (int) $line->quantity,
            ])->all(),
            'decision' => $approval?->decision,
            'decided_at' => $approval && $approval->created_at ? Carbon::parse($approval->created_at)->toIso8601String() : null,
            'can_respond' => $this->canRespond($row, $approval !== null),
        ];

        $detail = $this->base($row, $approval?->decision) + [
            'estimate_adjustment_required' => (bool) $row->estimate_adjustment_required,
            'can_respond_estimate' => $this->canRespond($row, $approval !== null),
            'estimate' => $estimate,
        ];

        return response()->json(['work_order' => $detail]);
    }

    private function summary(object $row, mixed $total): array
    {
        return $this->base($row, $row->approval_decision ?? null) + [
            'estimate_total' => $total === null ? null : (int) $total,
            'estimate_decision' => $row->approval_decision,
            'can_respond_estimate' => $this->canRespond($row, $row->approval_decision !== null),
        ];
    }

    private function base(object $row, ?string $decision = null): array
    {
        [$code, $label] = self::STATUS_LABELS[$row->status] ?? ['unknown', $row->status];
        if ($row->status === 'Menunggu Persetujuan' && $decision === 'disetujui') {
            [$code, $label] = ['approved', 'Estimasi Disetujui'];
        } elseif ($row->status === 'Menunggu Persetujuan' && $decision === 'ditolak') {
            [$code, $label] = ['rejected', 'Estimasi Ditolak'];
        }

        $bookingNumber = $row->booking_number ?? null;
        $queueNumber = $row->queue_number ?? null;
        $queueCode = $queueNumber === null ? null : sprintf('A-%03d', (int) $queueNumber);

        return [
            'id' => (int) $row->id,
            'number' => $row->number,
            'status' => $row->status,
            'status_code' => $code,
            'status_label' => $label,
            'vehicle' => [
                'plate' => $row->plate,
                'model' => $row->model,
                'year' => $row->vehicle_year === null ? null : (int) $row->vehicle_year,
            ],
            'complaint' => $row->complaint,
            'opened_at' => $this->iso($row->opened_at),
            'handed_over_at' => $this->iso($row->handed_over_at),
            'cancelled_at' => $this->iso($row->cancelled_at),
            'cancel_reason' => $row->cancel_reason,
            'booking_number' => $bookingNumber,
            'queue_code' => $queueCode,
        ];
    }

    private function canRespond(object $row, bool $hasDecision): bool
    {
        return $row->status === 'Menunggu Persetujuan' && !$hasDecision && !(bool) $row->estimate_adjustment_required;
    }

    private function iso(mixed $value): ?string
    {
        return $value === null ? null : Carbon::parse($value)->toIso8601String();
    }
}
