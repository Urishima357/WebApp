<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('customer_accounts', function (Blueprint $table) {
            $table->foreignId('customer_id')->nullable()->after('id')->constrained('customers')->restrictOnDelete();
        });

        Schema::table('vehicles', function (Blueprint $table) {
            $table->unsignedSmallInteger('year')->nullable()->after('model');
        });

        Schema::table('bookings', function (Blueprint $table) {
            $table->foreignId('vehicle_id')->nullable()->after('customer_account_id')->constrained('vehicles')->restrictOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('bookings', function (Blueprint $table) {
            $table->dropConstrainedForeignId('vehicle_id');
        });
        Schema::table('vehicles', function (Blueprint $table) {
            $table->dropColumn('year');
        });
        Schema::table('customer_accounts', function (Blueprint $table) {
            $table->dropConstrainedForeignId('customer_id');
        });
    }
};
