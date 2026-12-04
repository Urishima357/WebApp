<?php

namespace App\Modules\Identity;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;

class PilotSession
{
    public function show(Request $request)
    {
        $user = $request->user();

        return response()->json([
            'csrf' => $request->session()->token(),
            'user' => $user ? [
                'name' => $user->name,
                'role' => $user->role,
                'canWork' => $user->canWork(),
                'canReceive' => $user->canReceive(),
            ] : null,
        ])->header('Cache-Control', 'no-store');
    }

    public function login(Request $request)
    {
        $credentials = $request->validate(['email' => 'required|email|max:255', 'password' => 'required|string|max:72']);
        $credentials['email'] = strtolower($credentials['email']);
        if (strlen($credentials['password']) > 72 || str_contains($credentials['password'], "\0")
            || !Auth::attempt($credentials + ['is_active' => true])) {
            throw ValidationException::withMessages(['email' => 'Email atau kata sandi salah.']);
        }

        $request->session()->regenerate();
        $request->session()->put('pilot_session_version', $request->user()->session_version);
        return $this->show($request);
    }

    public function logout(Request $request)
    {
        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();
        return $this->show($request);
    }
}
