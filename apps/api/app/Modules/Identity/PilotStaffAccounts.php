<?php

namespace App\Modules\Identity;

use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PilotStaffAccounts
{
    private const ROLES = ['bengkel', 'gudang'];
    private const PASSWORD = ['string', 'min:12', 'max:72'];

    public function index(Request $request)
    {
        $this->requireOwner($request);

        return response()->json(User::query()->whereIn('role', self::ROLES)
            ->orderBy('name')->orderBy('id')->get()->map($this->account(...)));
    }

    public function store(Request $request)
    {
        $this->requireOwner($request);
        if (is_string($request->input('email'))) {
            $request->merge(['email' => strtolower($request->input('email'))]);
        }
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'email' => ['required', 'email', 'max:255'],
            'role' => ['required', Rule::in(self::ROLES)],
            'password' => ['required', ...self::PASSWORD],
        ]);
        $data['password'] = $this->hashPassword($data['password']);

        try {
            $user = User::create($data)->refresh();
        } catch (UniqueConstraintViolationException) {
            throw ValidationException::withMessages(['email' => 'Email ini sudah dipakai oleh akun lain.']);
        }

        return response()->json($this->account($user), 201);
    }

    public function update(Request $request, string $staff)
    {
        $this->requireOwner($request);
        $data = $request->validate([
            'role' => ['sometimes', 'required', Rule::in(self::ROLES)],
            'is_active' => ['sometimes', 'required', 'boolean'],
            'password' => ['sometimes', 'required', ...self::PASSWORD],
        ]);

        $passwordHash = isset($data['password']) ? $this->hashPassword($data['password']) : null;
        $user = DB::transaction(function () use ($staff, $data, $passwordHash) {
            $user = User::query()->whereIn('role', self::ROLES)->lockForUpdate()->findOrFail($staff);
            $user->role = $data['role'] ?? $user->role;
            $user->is_active = (bool) ($data['is_active'] ?? $user->is_active);
            if ($passwordHash !== null) {
                if (Hash::check($data['password'], $user->password)) {
                    throw ValidationException::withMessages(['password' => 'Gunakan kata sandi yang berbeda dari kata sandi lama.']);
                }
                $user->password = $passwordHash;
            }
            if ($user->isDirty()) {
                // Sessions store this version, so older cookies cannot resume after reactivation.
                $user->session_version++;
                $user->save();
            }

            return $user;
        });

        return response()->json($this->account($user));
    }

    private function requireOwner(Request $request): void
    {
        abort_unless($request->user()->role === 'owner', 403, 'Hanya Owner yang dapat mengelola akun staf.');
    }

    private function hashPassword(#[\SensitiveParameter] string $password): string
    {
        if (strlen($password) > 72 || str_contains($password, "\0")) {
            throw ValidationException::withMessages(['password' => 'Kata sandi maksimal 72 byte dan tidak boleh mengandung karakter NUL.']);
        }

        return Hash::make($password);
    }

    private function account(User $user): array
    {
        return $user->only(['id', 'name', 'email', 'role', 'is_active']);
    }
}
