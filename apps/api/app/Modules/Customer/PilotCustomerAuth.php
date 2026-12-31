<?php

namespace App\Modules\Customer;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

class PilotCustomerAuth
{
    public function handle(Request $request, Closure $next): Response
    {
        $token = PilotCustomerAccounts::bearerToken($request);
        if ($token === null) {
            return response()->json(['message' => 'Sesi tidak valid atau sudah berakhir.'], 401);
        }

        $now = now();
        $account = DB::table('customer_tokens as t')
            ->join('customer_accounts as a', 'a.id', '=', 't.customer_account_id')
            ->where('t.token_hash', hash('sha256', $token))
            ->whereNull('t.revoked_at')
            ->where('t.expires_at', '>', $now)
            ->where('a.is_active', true)
            ->first(['t.id as token_id', 'a.id', 'a.name', 'a.phone']);

        if (!$account) {
            return response()->json(['message' => 'Sesi tidak valid atau sudah berakhir.'], 401);
        }

        $lastUsed = DB::table('customer_tokens')->where('id', $account->token_id)->value('last_used_at');
        if ($lastUsed === null || strtotime((string) $lastUsed) < $now->copy()->subMinutes(5)->getTimestamp()) {
            DB::table('customer_tokens')->where('id', $account->token_id)->update([
                'last_used_at' => $now,
                'updated_at' => $now,
            ]);
        }

        $request->attributes->set('customer_token_id', (int) $account->token_id);
        $request->setUserResolver(fn () => (object) [
            'id' => (int) $account->id,
            'name' => $account->name,
            'phone' => $account->phone,
        ]);

        return $next($request);
    }
}
