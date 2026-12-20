<?php

namespace App\Modules\Identity;

use App\Models\User;
use App\Modules\Audit\PilotAudit;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class PilotStaffAccounts
{
    private const PASSWORD = ['string', 'min:12', 'max:72'];

    public function index(Request $request)
    {
        $roles = $this->roles($request, ownerOnly: $request->boolean('archived'));
        $query = User::query()->whereIn('role', $roles);
        if ($request->boolean('archived')) {
            $query->whereNotNull('archived_at');
        } else {
            $query->whereNull('archived_at');
        }
        return response()->json($query->orderBy('name')->orderBy('id')->get()->map($this->account(...)));
    }

    public function store(Request $request)
    {
        $roles = $this->roles($request);
        if (is_string($request->input('username'))) {
            $request->merge(['username' => Username::normalize($request->input('username'))]);
        }
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'username' => [...Username::RULES, Rule::unique('users', 'username')],
            'role' => ['required', 'string', Rule::in($roles)],
            'password' => ['required', ...self::PASSWORD],
        ], ['username.regex' => Username::FORMAT, 'username.unique' => 'Username ini sudah dipakai. Pilih username lain.']);
        $data['password'] = $this->hashPassword($data['password']);

        try {
            $user = DB::transaction(function () use ($request, $data) {
                $this->lockActor($request);
                $account = User::create($data)->refresh();
                PilotAudit::record($request, 'staff.create', 'identity', $account->id, [], $account->only(['role', 'is_active']));
                return $account;
            }, 3);
        } catch (UniqueConstraintViolationException) {
            throw ValidationException::withMessages(['username' => 'Username ini sudah dipakai. Pilih username lain.']);
        }

        return response()->json($this->account($user), 201);
    }

    public function update(Request $request, string $staff)
    {
        $roles = $this->roles($request, ownerOnly: true);
        $data = $request->validate([
            'role' => ['sometimes', 'required', 'string', Rule::in($roles)],
            'is_active' => ['sometimes', 'required', 'boolean'],
            'password' => ['sometimes', 'required', ...self::PASSWORD],
            'revision' => ['sometimes', 'required', 'integer', 'min:0'],
        ]);
        $passwordHash = isset($data['password']) ? $this->hashPassword($data['password']) : null;
        $user = DB::transaction(function () use ($request, $staff, $data, $passwordHash, $roles) {
            $this->lockActor($request);
            $user = $this->target($roles, $staff, $data['revision'] ?? null);
            $before = $user->only(['role', 'is_active']);
            $user->role = $data['role'] ?? $user->role;
            $user->is_active = (bool) ($data['is_active'] ?? $user->is_active);
            if ($passwordHash !== null) {
                if (Hash::check($data['password'], $user->password)) {
                    throw ValidationException::withMessages(['password' => 'Gunakan kata sandi yang berbeda dari kata sandi lama.']);
                }
                $user->password = $passwordHash;
            }
            if ($user->isDirty()) {
                $user->session_version++;
                $user->save();
                $action = $passwordHash !== null ? 'staff.reset' : 'staff.update';
                PilotAudit::record($request, $action, 'identity', $user->id, $before, $user->only(['role', 'is_active']));
            }
            return $user;
        }, 3);

        return response()->json($this->account($user));
    }

    public function destroy(Request $request, string $staff)
    {
        $this->changeArchive($request, $staff, false);
        return response()->noContent();
    }

    public function restore(Request $request, string $staff)
    {
        $this->changeArchive($request, $staff, true);
        return response()->noContent();
    }

    private function changeArchive(Request $request, string $staff, bool $restore): void
    {
        $roles = $this->roles($request, ownerOnly: $restore);
        $data = $request->validate(['revision' => ['required', 'integer', 'min:0']]);
        DB::transaction(function () use ($request, $staff, $restore, $roles, $data) {
            $this->lockActor($request);
            $user = $this->target($roles, $staff, $data['revision'], archived: $restore);
            $before = $user->only(['role', 'is_active']) + ['archived' => $restore];
            // Restoring a record does not restore access. Only Owner can reactivate it separately.
            $user->archived_at = $restore ? null : now();
            $user->is_active = false;
            $user->session_version++;
            $user->save();
            PilotAudit::record($request, $restore ? 'staff.restore' : 'staff.delete', 'identity', $user->id,
                $before, $user->only(['role', 'is_active']) + ['archived' => !$restore]);
        }, 3);
    }

    private function roles(Request $request, bool $ownerOnly = false): array
    {
        $actor = $request->user();
        $roles = $actor->managedRoles();
        abort_if(!$roles || ($ownerOnly && $actor->role !== 'owner'), 403, 'Anda tidak berwenang mengelola akun ini.');
        return $roles;
    }

    private function lockActor(Request $request): void
    {
        // Recheck the actor after validation/hashing: another Owner may have revoked this session.
        $actor = $request->user();
        $current = User::query()->lockForUpdate()->find($actor->id);
        abort_unless($current && $current->is_active && $current->archived_at === null
            && $current->role === $actor->role && $current->session_version === $request->session()->get('pilot_session_version'), 401);
    }

    private function target(array $roles, string $id, ?int $revision, bool $archived = false): User
    {
        $user = User::query()->whereIn('role', $roles)->lockForUpdate()->findOrFail($id);
        abort_if(($user->archived_at !== null) !== $archived || ($revision !== null && $revision !== $user->session_version),
            409, 'Akun sudah berubah. Tutup dialog dan muat ulang daftar.');
        return $user;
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
        return $user->only(['id', 'name', 'username', 'role', 'is_active']) + ['revision' => $user->session_version];
    }
}
