<?php

namespace App\Modules\Identity;

use App\Models\User;
use App\Modules\Audit\PilotAudit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;

class PilotSession
{
    public function show(Request $request)
    {
        $user = $request->user();
        $minutes = (int) config('session.lifetime');
        return response()->json([
            'csrf' => $request->session()->token(),
            'lifetime_minutes' => $minutes,
            'remaining_seconds' => $user ? max(0, (int) $request->session()->get('pilot_last_active') + 60 * $minutes - time()) : 0,
            'user' => $user ? [
                'id' => $user->id,
                'name' => $user->name,
                'role' => $user->role,
                'canWork' => $user->canWork(),
                'canReceive' => $user->canReceive(),
            ] : null,
        ])->header('Cache-Control', 'no-store');
    }

    public function login(Request $request)
    {
        if (is_string($request->input('username'))) {
            $request->merge(['username' => Username::normalize($request->input('username'))]);
        }
        $credentials = $request->validate([
            'username' => Username::RULES,
            'password' => ['required', 'string', 'max:72'],
        ], ['username.regex' => Username::FORMAT]);
        $identity = hash_hmac('sha256', $credentials['username'], config('app.key'));
        $ip = 'login:ip:'.hash('sha256', (string) $request->ip());
        $account = 'login:account:'.$identity;
        if (RateLimiter::tooManyAttempts($ip, 30) || RateLimiter::tooManyAttempts($account, 6)) {
            $wait = max(RateLimiter::availableIn($account), RateLimiter::availableIn($ip));
            return response()->json(['message' => 'Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.'], 429)
                ->header('Retry-After', (string) max(1, $wait));
        }
        // Laravel looks up these constraints before checking the password hash.
        // Keep one response for a missing, disabled, or unauthorized team member.
        if (strlen($credentials['password']) > 72 || str_contains($credentials['password'], "\0")
            || !Auth::attempt($credentials + ['is_active' => true, 'archived_at' => null, 'role' => User::TEAM_ROLES])) {
            RateLimiter::hit($ip, 60);
            $attempts = RateLimiter::hit($account, 60);
            if ($attempts === 3 || $attempts === 6) {
                PilotAudit::record($request, 'login.failed', 'identity', substr($identity, 0, 16), [], ['attempts' => $attempts]);
            }
            throw ValidationException::withMessages(['username' => 'Username atau kata sandi salah.']);
        }
        RateLimiter::clear($account);
        $request->session()->regenerate();
        $request->session()->put('pilot_session_version', $request->user()->session_version);
        $request->session()->put('pilot_last_active', time());
        PilotAudit::record($request, 'login', 'identity', $request->user()->id);
        return $this->show($request);
    }

    public function logout(Request $request)
    {
        try {
            PilotAudit::record($request, 'logout', 'identity', $request->user()->id);
        } catch (\Throwable $error) {
            report($error); // A logging failure must never block a requested sign-out.
        }
        Auth::logoutCurrentDevice();
        $request->session()->invalidate();
        $request->session()->regenerateToken();
        return $this->show($request);
    }
}
