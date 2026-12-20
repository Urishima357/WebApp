<?php

namespace App\Modules\Finance;

use App\Modules\Audit\PilotAudit;
use App\Support\PilotPage;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class PilotExpenses
{
    public const CATEGORIES = ['supplier', 'payroll', 'utilities', 'rent', 'other'];
    private const FIELDS = ['id', 'paid_on', 'category', 'description', 'amount', 'reference', 'voided_at', 'void_reason'];
    private const MAX_AMOUNT = 1000000000000;

    public function index(Request $request): array
    {
        $this->requireOwner($request);
        $data = $request->validate([
            'page' => 'sometimes|integer|min:1|max:1000000',
            'per_page' => 'sometimes|integer|min:1|max:100',
            'from' => 'nullable|date_format:Y-m-d|after_or_equal:1000-01-01',
            'to' => 'nullable|date_format:Y-m-d|after_or_equal:1000-01-01',
            'category' => ['nullable', Rule::in(self::CATEGORIES)],
            'status' => ['nullable', Rule::in(['active', 'void', 'all'])],
            'request_id' => 'nullable|uuid',
        ]);
        if (isset($data['from'], $data['to']) && $data['from'] > $data['to']) {
            throw ValidationException::withMessages(['to' => 'Tanggal akhir tidak boleh sebelum tanggal awal.']);
        }
        $query = DB::table('expenses');
        if (isset($data['request_id'])) {
            $query->where('request_id', strtolower($data['request_id']))->where('created_by', $request->user()->id);
        }
        if (isset($data['from'])) {
            $query->where('paid_on', '>=', $data['from']);
        }
        if (isset($data['to'])) {
            $query->where('paid_on', '<=', $data['to']);
        }
        if (isset($data['category'])) {
            $query->where('category', $data['category']);
        }
        match ($data['status'] ?? 'active') {
            'active' => $query->whereNull('voided_at'),
            'void' => $query->whereNotNull('voided_at'),
            default => null,
        };
        return DB::transaction(function () use ($query, $data) {
            $page = PilotPage::get($query->orderByDesc('paid_on')->orderByDesc('id'), self::FIELDS,
                (int) ($data['page'] ?? 1), (int) ($data['per_page'] ?? 20));
            $page['data'] = array_map(self::row(...), $page['data']);
            return $page;
        });
    }

    public function store(Request $request)
    {
        $this->requireOwner($request);
        $data = $request->validate([
            'request_id' => 'required|uuid',
            'paid_on' => 'required|date_format:Y-m-d|after_or_equal:1000-01-01|before_or_equal:'.now('Asia/Jakarta')->toDateString(),
            'category' => ['required', 'string', Rule::in(self::CATEGORIES)],
            'description' => 'required|string|max:1200', 'amount' => 'required|integer|min:1|max:'.self::MAX_AMOUNT,
            'reference' => 'nullable|string|max:80',
        ], ['paid_on.before_or_equal' => 'Tanggal bayar tidak boleh di masa depan.']);
        $requestId = strtolower($data['request_id']);
        $actor = (int) $request->user()->id;
        $fields = [
            'paid_on' => $data['paid_on'], 'category' => $data['category'], 'description' => trim($data['description']),
            'amount' => (int) $data['amount'], 'reference' => isset($data['reference']) && trim($data['reference']) !== '' ? trim($data['reference']) : null,
        ];
        if ($fields['description'] === '') {
            throw ValidationException::withMessages(['description' => 'Isi keterangan pengeluaran.']);
        }
        try {
            [$row, $created] = DB::transaction(function () use ($request, $requestId, $actor, $fields) {
                $this->lockOwner($request);
                if ($previous = DB::table('expenses')->where('request_id', $requestId)->first()) {
                    return [$this->replay($previous, $actor, $fields), false];
                }
                $id = DB::table('expenses')->insertGetId($fields + ['request_id' => $requestId, 'created_by' => $actor, 'created_at' => now('Asia/Jakarta')]);
                $row = DB::table('expenses')->find($id);
                PilotAudit::record($request, 'expense.create', 'finance', $id, [], self::auditState($row));
                return [$row, true];
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            $row = DB::transaction(function () use ($request, $requestId, $actor, $fields, $error) {
                $this->lockOwner($request);
                $previous = DB::table('expenses')->where('request_id', $requestId)->first();
                if (!$previous) {
                    throw $error;
                }
                return $this->replay($previous, $actor, $fields);
            });
            $created = false;
        }
        return response()->json(self::row($row), $created ? 201 : 200);
    }

    public function void(Request $request, int $expense)
    {
        $this->requireOwner($request);
        $data = $request->validate(['reason' => 'required|string|max:1200']);
        $reason = trim($data['reason']);
        if ($reason === '') {
            throw ValidationException::withMessages(['reason' => 'Isi alasan pembatalan.']);
        }
        return DB::transaction(function () use ($request, $expense, $reason) {
            $this->lockOwner($request);
            $previous = DB::table('expenses')->where('id', $expense)->lockForUpdate()->first();
            abort_if($previous === null, 404, 'Pengeluaran tidak ditemukan.');
            if ($previous->voided_at !== null) {
                abort_unless($previous->void_reason === $reason, 409, 'Pengeluaran sudah dibatalkan dengan alasan lain.');
                return self::row($previous);
            }
            DB::table('expenses')->where('id', $expense)->update([
                'voided_at' => now('Asia/Jakarta'), 'voided_by' => $request->user()->id, 'void_reason' => $reason,
            ]);
            $row = DB::table('expenses')->find($expense);
            PilotAudit::record($request, 'expense.void', 'finance', $expense, self::auditState($previous), self::auditState($row));
            return self::row($row);
        }, 3);
    }

    private function replay(object $previous, int $actor, array $fields): object
    {
        abort_unless((int) $previous->created_by === $actor, 409, 'ID penyimpanan sudah digunakan. Periksa daftar pengeluaran.');
        foreach ($fields as $key => $value) {
            $saved = $key === 'amount' ? (int) $previous->amount : $previous->$key;
            abort_unless($saved === $value, 409, 'Data berbeda dari permintaan sebelumnya. Periksa daftar pengeluaran.');
        }
        return $previous;
    }

    private function requireOwner(Request $request): void
    {
        abort_unless($request->user()?->role === 'owner', 403, 'Hanya Owner dapat mengelola pengeluaran.');
    }

    private function lockOwner(Request $request): void
    {
        $actor = DB::table('users')->where('id', $request->user()->id)->lockForUpdate()->first();
        abort_unless($actor && $actor->role === 'owner' && $actor->is_active && $actor->archived_at === null
            && (int) $actor->session_version === (int) $request->session()->get('pilot_session_version'), 401);
    }

    private static function row(object $row): array
    {
        $value = array_intersect_key((array) $row, array_flip(self::FIELDS));
        $value['id'] = (int) $row->id;
        $value['amount'] = (string) $row->amount;
        return $value;
    }

    private static function auditState(object $row): array
    {
        return ['paid_on' => $row->paid_on, 'category' => $row->category, 'amount' => (string) $row->amount, 'voided' => $row->voided_at !== null];
    }
}
