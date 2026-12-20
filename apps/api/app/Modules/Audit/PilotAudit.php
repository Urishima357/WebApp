<?php

namespace App\Modules\Audit;

use App\Support\PilotPage;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class PilotAudit
{
    /** Capture business changes, never request bodies or unrestricted model attributes. */
    public static function record(Request $request, string $action, string $module, int|string $objectId,
        array $before = [], array $after = [], ?string $reason = null): void
    {
        self::append($request->user()?->id, $action, $module, $objectId, $before, $after, $reason);
    }

    public static function console(string $action, int $accountId, array $details): void
    {
        self::append(null, $action, 'identity', $accountId, [], $details, 'Administrasi lokal');
    }

    private static function append(?int $actor, string $action, string $module, int|string $objectId,
        array $before, array $after, ?string $reason): void
    {
        $document = $after['number'] ?? $after['work_number'] ?? $after['inventory_code']
            ?? $before['number'] ?? $before['inventory_code'] ?? null;
        DB::table('audit_events')->insert([
            'actor_id' => $actor,
            'action' => $action,
            'module' => $module,
            'object_id' => (string) $objectId,
            'document' => $document,
            'before_data' => $before ? json_encode(self::safe($before), JSON_THROW_ON_ERROR) : null,
            'after_data' => $after ? json_encode(self::safe($after), JSON_THROW_ON_ERROR) : null,
            'reason' => $reason,
            'recorded_at' => now(),
        ]);
    }

    private static function safe(array $values): array
    {
        $clean = [];
        foreach ($values as $key => $value) {
            if (preg_match('/password|token|cookie|secret|session|signature|credential|username|email|phone|path|data_uri|^name$|complaint|inspection|notes/i', (string) $key)) {
                continue;
            }
            if (is_object($value) || is_resource($value)) {
                continue;
            }
            $clean[$key] = is_array($value) ? self::safe($value) : $value;
        }
        return $clean;
    }

    public function index(Request $request): array
    {
        abort_unless($request->user()->role === 'owner', 403);
        $data = $request->validate([
            'page' => 'sometimes|integer|min:1', 'per_page' => 'sometimes|integer|min:1|max:100',
            'q' => 'nullable|string|max:100', 'module' => 'nullable|string|max:64',
            'actor' => 'nullable|string|max:100', 'from' => 'nullable|date_format:Y-m-d',
            'to' => 'nullable|date_format:Y-m-d',
        ]);
        $query = DB::table('audit_events as a')->leftJoin('users as u', 'a.actor_id', '=', 'u.id');
        if (($data['module'] ?? '') !== '') {
            $query->where('a.module', $data['module']);
        }
        if (($data['actor'] ?? '') !== '') {
            $query->where('u.name', 'like', '%'.$data['actor'].'%');
        }
        if (isset($data['from'])) {
            $query->where('a.recorded_at', '>=', $data['from'].' 00:00:00');
        }
        if (isset($data['to'])) {
            $query->where('a.recorded_at', '<=', $data['to'].' 23:59:59');
        }
        if (($data['q'] ?? '') !== '') {
            $q = $data['q'];
            $query->where(fn ($sub) => $sub->where('a.object_id', $q)
                ->orWhere('a.document', 'like', '%'.$q.'%')->orWhere('a.action', 'like', '%'.$q.'%')
                ->orWhere('a.after_data->invoice_number', 'like', '%'.$q.'%'));
        }
        $page = PilotPage::get($query->orderByDesc('a.id'), ['a.*', 'u.name as actor'],
            (int) ($data['page'] ?? 1), (int) ($data['per_page'] ?? 20));
        foreach ($page['data'] as $row) {
            foreach (['before_data', 'after_data'] as $key) {
                $row->$key = $row->$key === null ? null : json_decode($row->$key, true, flags: JSON_THROW_ON_ERROR);
            }
        }
        $page['modules'] = DB::table('audit_events')->distinct()->orderBy('module')->pluck('module');
        return $page;
    }
}
