<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('approvals', function (Blueprint $table) {
            $table->unsignedBigInteger('user_id')->nullable()->change();
            $table->foreignId('customer_account_id')->nullable()->after('user_id')
                ->constrained('customer_accounts')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        if (DB::table('approvals')->whereNotNull('customer_account_id')->exists()) {
            throw new RuntimeException('Keputusan pelanggan sudah tercatat; pulihkan cadangan untuk rollback.');
        }
        Schema::table('approvals', function (Blueprint $table) {
            $table->dropConstrainedForeignId('customer_account_id');
            $table->unsignedBigInteger('user_id')->nullable(false)->change();
        });
    }
};
