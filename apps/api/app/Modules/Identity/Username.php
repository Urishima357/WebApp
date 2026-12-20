<?php

namespace App\Modules\Identity;

final class Username
{
    public const RULES = ['bail', 'required', 'string', 'regex:/\A[a-z0-9][a-z0-9._-]{2,31}\z/'];
    public const FORMAT = 'Username harus 3–32 karakter, diawali huruf atau angka. Gunakan huruf A–Z, angka, titik, garis bawah, atau tanda hubung.';

    public static function normalize(string $value): string
    {
        return strtolower(trim($value));
    }
}
