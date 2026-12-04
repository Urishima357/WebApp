<?php

namespace App\Modules\Identity;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

class CheckPilotSession
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if ($user && (!$user->is_active || $request->session()->get('pilot_session_version', 0) !== $user->session_version)) {
            Auth::logoutCurrentDevice();
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return $next($request);
    }
}
