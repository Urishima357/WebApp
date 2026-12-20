<?php

namespace App\Models;

use Illuminate\Foundation\Auth\User as Authenticatable;

class User extends Authenticatable
{
    public const STAFF_ROLES = ['bengkel', 'gudang'];
    public const MANAGED_ROLES = ['admin', ...self::STAFF_ROLES];
    public const TEAM_ROLES = ['owner', ...self::MANAGED_ROLES];

    public function managedRoles(): array
    {
        return match ($this->role) {
            'owner' => self::MANAGED_ROLES,
            'admin' => self::STAFF_ROLES,
            default => [],
        };
    }

    protected $fillable = ['name', 'username', 'password', 'role'];
    protected $hidden = ['email', 'password', 'remember_token', 'session_version'];

    protected $casts = ['is_active' => 'boolean', 'session_version' => 'integer'];

    public function canWork(): bool
    {
        return in_array($this->role, ['owner', 'bengkel'], true);
    }

    public function canReceive(): bool
    {
        return in_array($this->role, ['owner', 'gudang'], true);
    }
}
