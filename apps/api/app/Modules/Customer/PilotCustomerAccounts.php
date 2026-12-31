<?php

namespace App\Modules\Customer;

use App\Modules\Workshop\PilotCatalog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;

class PilotCustomerAccounts
{
    public const TOKEN_TTL_DAYS = 30;

    public function register(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'phone' => ['required', 'string', 'max:32'],
            'password' => ['required', 'string', 'min:8', 'max:72'],
        ], [
            'password.min' => 'Kata sandi minimal 8 karakter.',
        ]);

        $phone = trim($data['phone']);
        $phoneKey = PilotCatalog::phoneKey($phone);
        if ($phoneKey === null || strlen($phoneKey) < 8 || strlen($phoneKey) > 20) {
            throw ValidationException::withMessages(['phone' => 'Nomor HP tidak valid.']);
        }
        if (str_contains($data['password'], "\0")) {
            throw ValidationException::withMessages(['password' => 'Kata sandi tidak valid.']);
        }
        if (DB::table('customer_accounts')->where('phone_key', $phoneKey)->exists()) {
            throw ValidationException::withMessages(['phone' => 'Nomor HP sudah terdaftar. Silakan masuk.']);
        }

        $now = now();
        $issued = DB::transaction(function () use ($data, $phone, $phoneKey, $now) {
            $id = (int) DB::table('customer_accounts')->insertGetId([
                'name' => trim($data['name']),
                'phone' => $phone,
                'phone_key' => $phoneKey,
                'password' => Hash::make($data['password']),
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            $customerId = PilotCustomerLink::ensureCustomerId($id);
            $issued = $this->issueToken($id);
            $issued['id'] = $id;
            $issued['customer_id'] = $customerId;

            return $issued;
        }, 3);

        return response()->json([
            'token' => $issued['token'],
            'token_type' => 'Bearer',
            'expires_at' => $issued['expires_at'],
            'customer' => [
                'id' => $issued['id'],
                'customer_id' => $issued['customer_id'],
                'name' => trim($data['name']),
                'phone' => $phone,
            ],
        ], 201);
    }

    public function login(Request $request): JsonResponse
    {
        $data = $request->validate([
            'phone' => ['required', 'string', 'max:32'],
            'password' => ['required', 'string', 'max:72'],
        ]);

        $phoneKey = PilotCatalog::phoneKey($data['phone']);
        $identity = hash_hmac('sha256', (string) $phoneKey, config('app.key'));
        $ipKey = 'customer-login:ip:'.hash('sha256', (string) $request->ip());
        $accountKey = 'customer-login:account:'.$identity;
        if (RateLimiter::tooManyAttempts($ipKey, 30) || RateLimiter::tooManyAttempts($accountKey, 6)) {
            $wait = max(RateLimiter::availableIn($accountKey), RateLimiter::availableIn($ipKey));

            return response()->json(['message' => 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.'], 429)
                ->header('Retry-After', (string) max(1, $wait));
        }

        $account = $phoneKey === null
            ? null
            : DB::table('customer_accounts')->where('phone_key', $phoneKey)->first();
        if (!$account || !$account->is_active || strlen($data['password']) > 72
            || str_contains($data['password'], "\0")
            || !Hash::check($data['password'], $account->password)) {
            RateLimiter::hit($ipKey, 60);
            RateLimiter::hit($accountKey, 60);
            throw ValidationException::withMessages(['phone' => 'Nomor HP atau kata sandi salah.']);
        }
        RateLimiter::clear($accountKey);

        $issued = $this->issueToken((int) $account->id);

        return response()->json([
            'token' => $issued['token'],
            'token_type' => 'Bearer',
            'expires_at' => $issued['expires_at'],
            'customer' => [
                'id' => (int) $account->id,
                'customer_id' => $account->customer_id === null ? null : (int) $account->customer_id,
                'name' => $account->name,
                'phone' => $account->phone,
            ],
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        $tokenId = (int) $request->attributes->get('customer_token_id');
        $now = now();
        $updated = DB::table('customer_tokens')
            ->where('id', $tokenId)
            ->whereNull('revoked_at')
            ->update(['revoked_at' => $now, 'updated_at' => $now]);
        abort_if($updated === 0, 401, 'Sesi tidak valid atau sudah berakhir.');

        return response()->json(['message' => 'Berhasil keluar.']);
    }

    public static function bearerToken(Request $request): ?string
    {
        $header = trim((string) $request->header('Authorization', ''));
        if (preg_match('/\ABearer\s+([A-Za-z0-9]{64})\z/', $header, $match) !== 1) {
            return null;
        }

        return $match[1];
    }

    private function issueToken(int $accountId): array
    {
        $token = bin2hex(random_bytes(32));
        $now = now();
        $expires = $now->copy()->addDays(self::TOKEN_TTL_DAYS);
        DB::table('customer_tokens')->insert([
            'customer_account_id' => $accountId,
            'token_hash' => hash('sha256', $token),
            'expires_at' => $expires,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return ['token' => $token, 'expires_at' => $expires->toIso8601String()];
    }
}
