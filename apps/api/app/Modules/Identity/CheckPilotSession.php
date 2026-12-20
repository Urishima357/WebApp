<?php

namespace App\Modules\Identity;

use App\Models\User;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

class CheckPilotSession
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        $session = $request->session();
        $probe = $request->isMethod('GET') && $request->is('pilot/api/session');
        $last = (int) $session->get('pilot_last_active', 0);
        $expired = $last <= time() - 60 * (int) config('session.lifetime');
        if ($user && (!$user->is_active || $user->archived_at !== null || !in_array($user->role, User::TEAM_ROLES, true)
            || $session->get('pilot_session_version') !== $user->session_version || $expired)) {
            Auth::logoutCurrentDevice();
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        } elseif ($user && !$probe) {
            $session->put('pilot_last_active', time());
        }
        // Laravel accepts same-origin requests without the header. The explicit header also
        // binds a stale browser tab to the identity that opened its form.
        if (!$request->isMethodSafe() || (!$probe && $request->user() && $request->hasHeader('X-CSRF-TOKEN'))) {
            $token = $request->header('X-CSRF-TOKEN');
            abort_unless(is_string($token) && hash_equals($session->token(), $token), 419, 'Sesi berakhir. Silakan masuk kembali.');
        }
        // Admin Staf is an account-only role. New business routes must not be accessible by default.
        if ($request->user()?->role === 'admin') {
            abort_unless($request->is('pilot/api/session') || $request->route()?->getControllerClass() === PilotStaffAccounts::class,
                403, 'Admin Staf hanya dapat mengelola akun staf.');
        }
        return $next($request);
    }
}
