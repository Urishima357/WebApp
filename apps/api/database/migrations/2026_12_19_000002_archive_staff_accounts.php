<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Keep staff IDs, reserved usernames and all existing transaction references.
        Schema::whenTableDoesntHaveColumn('users', 'archived_at', fn (Blueprint $table) => $table->dateTime('archived_at')->nullable());
    }

    public function down(): void
    {
        if (DB::table('users')->whereNotNull('archived_at')->exists() || DB::table('users')->where('role', 'admin')->exists()) {
            throw new RuntimeException('Ada akun Admin Staf atau akun yang dihapus. Pulihkan cadangan bila perlu.');
        }
        Schema::table('users', fn (Blueprint $table) => $table->dropColumn('archived_at'));
    }
};
