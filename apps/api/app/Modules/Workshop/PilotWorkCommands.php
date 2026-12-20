<?php

namespace App\Modules\Workshop;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class PilotWorkCommands
{
    /** Called with the WO locked; persist only successful commands with safe response data. */
    public static function run(Request $request, int $work, string $action, int|string|null $key, array $data, callable $apply): array
    {
        if ($key === null) {
            return $apply();
        }

        $scope = ['work_order_id' => $work, 'action' => $action, 'command_key' => strtolower((string) $key)];
        $fingerprint = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));
        $actor = (int) $request->user()->id;
        $existing = DB::table('work_commands')->where($scope)->first();
        if ($existing) {
            abort_unless((int) $existing->user_id === $actor && hash_equals($existing->fingerprint, $fingerprint), 409,
                'Permintaan sudah dipakai dengan isi atau akun berbeda. Muat ulang WO sebelum melanjutkan.');
            return json_decode($existing->result, true, flags: JSON_THROW_ON_ERROR);
        }

        $result = $apply();
        DB::table('work_commands')->insert([
            ...$scope,
            'user_id' => $actor,
            'fingerprint' => $fingerprint,
            'reason' => $data['reason'] ?? null,
            'result' => json_encode($result, JSON_THROW_ON_ERROR),
            'created_at' => now(),
        ]);
        return $result;
    }
}
