<?php

use App\Models\User;
use App\Modules\Audit\PilotAudit;
use App\Modules\Identity\OwnerRecovery;
use App\Modules\Identity\Username;
use App\Support\PilotDeployment;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;

Artisan::command('pilot:preflight', function () {
    $failed = false;
    foreach (PilotDeployment::checks() as $label => $ok) {
        if ($ok) {
            $this->info('OK    '.$label);
        } else {
            $this->error('GAGAL '.$label);
            $failed = true;
        }
    }
    return $failed ? 1 : 0;
})->purpose('Periksa rilis production tanpa mengubah akun, transaksi, atau skema');

Artisan::command('pilot:account {username} {role} {name}', function () {
    if ($this->argument('role') !== 'owner' || User::query()->exists()) {
        $this->error('Terminal hanya untuk Owner pertama di instalasi kosong. Gunakan menu Akun Staf sebagai Owner.');
        return 1;
    }
    if (!$this->input->isInteractive()) {
        $this->error('Buat Owner pertama melalui terminal interaktif.');
        return 1;
    }
    $data = Validator::make([
        'username' => Username::normalize($this->argument('username')),
        'name' => trim($this->argument('name')),
        'password' => $this->secret('Kata sandi Owner pertama (minimal 12 karakter)'),
    ], [
        'username' => Username::RULES,
        'name' => 'required|string|max:100',
        'password' => 'required|string|min:12|max:72',
    ], ['username.regex' => Username::FORMAT])->validate();
    if (strlen($data['password']) > 72 || str_contains($data['password'], "\0")
        || $data['password'] !== $this->secret('Ulangi kata sandi Owner')) {
        $this->error('Kata sandi maksimal 72 byte dan kedua isian harus sama.');
        return 1;
    }
    $data['password'] = Hash::make($data['password']);
    $created = DB::transaction(function () use ($data) {
        // Serialize first-account creation even when two terminals started with an empty users table.
        if (!DB::table('catalog_write_locks')->where('scope', 'owner_bootstrap')->lockForUpdate()->first()
            || User::query()->exists()) {
            return false;
        }
        $user = User::create($data + ['role' => 'owner']);
        PilotAudit::console('account.create', $user->id, ['role' => 'owner']);
        return true;
    });
    if (!$created) {
        $this->error('Owner tidak dibuat. Periksa migrasi dan akun yang sudah ada.');
        return 1;
    }
    $this->info('Owner pertama dibuat. Kelola akun staf melalui aplikasi.');
    return 0;
})->purpose('Siapkan satu Owner pertama saat instalasi kosong');

Artisan::command('pilot:recover-owner {username}', function () {
    if (!$this->input->isInteractive()) {
        $this->error('Pemulihan wajib melalui terminal interaktif administrator.');
        return 1;
    }
    $username = Username::normalize($this->argument('username'));
    if (!$this->confirm('Ganti kata sandi Owner ini dan cabut semua sesinya?')) {
        return 1;
    }
    $password = $this->secret('Kata sandi baru, minimal 12 karakter');
    if (!is_string($password) || mb_strlen($password) < 12 || strlen($password) > 72 || trim($password) === ''
        || str_contains($password, "\0") || $password !== $this->secret('Ulangi kata sandi baru')) {
        $this->error('Kata sandi tidak sesuai atau konfirmasi berbeda.');
        return 1;
    }
    if (!OwnerRecovery::reset($username, $password)) {
        $this->error('Periksa username Owner aktif dan gunakan kata sandi yang berbeda.');
        return 1;
    }
    $this->info('Kata sandi Owner diganti. Semua sesi lama telah dicabut.');
    return 0;
})->purpose('Pulihkan akses Owner aktif melalui terminal administrator');
