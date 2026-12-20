<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() === 'sqlite') {
            Schema::withoutForeignKeyConstraints(function () {
                DB::transaction(function () {
                    $this->upgrade();
                    if (DB::select('PRAGMA foreign_key_check')) {
                        throw new RuntimeException('Relasi akun tidak valid setelah migrasi username.');
                    }
                });
            });
        } else {
            $this->upgrade();
        }
    }

    private function upgrade(): void
    {
        // MySQL DDL commits implicitly. A retry must not rename an existing username.
        Schema::whenTableDoesntHaveColumn('users', 'username', fn (Blueprint $t) => $t->string('username', 32)->nullable());
        Schema::whenTableDoesntHaveIndex('users', 'users_username_unique', fn (Blueprint $t) => $t->unique('username'));
        DB::transaction(function () {
            DB::table('users')->whereNull('username')->select('id', 'email')->chunkById(200, function ($accounts) {
                foreach ($accounts as $account) {
                    $prefix = strtolower(explode('@', (string) $account->email, 2)[0]);
                    $base = substr(ltrim(preg_replace('/[^a-z0-9._-]+/', '-', $prefix), '._-'), 0, 32);
                    if (strlen($base) < 3) {
                        $base = 'tim-'.$account->id;
                    }
                    $username = $base;
                    $attempt = 0;
                    while (DB::table('users')->where('username', $username)->exists()) {
                        $suffix = '-'.$account->id.($attempt ? '-'.$attempt : '');
                        $username = substr($base, 0, 32 - strlen($suffix)).$suffix;
                        $attempt++;
                    }
                    DB::table('users')->where('id', $account->id)->update(['username' => $username]);
                }
            });
            DB::table('catalog_write_locks')->insertOrIgnore(['scope' => 'owner_bootstrap']);
        });
        Schema::table('users', function (Blueprint $t) {
            $t->string('username', 32)->nullable(false)->change();
            // Preserve historical addresses for the operator. New users have no email.
            $t->string('email')->nullable()->change();
        });
    }

    public function down(): void
    {
        throw new RuntimeException('Akun baru tidak memerlukan email. Pulihkan cadangan berpasangan untuk kembali ke versi lama.');
    }
};
