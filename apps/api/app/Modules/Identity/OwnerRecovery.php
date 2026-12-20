<?php

namespace App\Modules\Identity;

use App\Models\User;
use App\Modules\Audit\PilotAudit;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

/** Local administrator operation only. Deliberately not registered on any HTTP route. */
final class OwnerRecovery
{
    public static function reset(string $username, #[\SensitiveParameter] string $password): bool
    {
        if (!app()->runningInConsole() || mb_strlen($password) < 12 || strlen($password) > 72
            || trim($password) === '' || str_contains($password, "\0")) {
            return false;
        }
        return DB::transaction(function () use ($username, $password) {
            $owner = User::where(['username' => Username::normalize($username), 'role' => 'owner', 'is_active' => true])
                ->lockForUpdate()->first();
            if (!$owner || Hash::check($password, $owner->password)) {
                return false;
            }
            $owner->password = Hash::make($password);
            $owner->session_version++;
            $owner->save();
            PilotAudit::console('owner.recover', $owner->id, ['role' => 'owner']);
            return true;
        });
    }
}
