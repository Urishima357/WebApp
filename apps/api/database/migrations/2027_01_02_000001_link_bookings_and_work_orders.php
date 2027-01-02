<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('bookings', function (Blueprint $table) {
            $table->timestamp('arrived_at')->nullable()->after('cancelled_at');
        });

        Schema::table('work_orders', function (Blueprint $table) {
            $table->foreignId('booking_id')->nullable()->after('vehicle_id')->constrained('bookings')->nullOnDelete();
            $table->unique('booking_id');
        });
    }

    public function down(): void
    {
        Schema::table('work_orders', function (Blueprint $table) {
            $table->dropUnique(['booking_id']);
            $table->dropConstrainedForeignId('booking_id');
        });

        Schema::table('bookings', function (Blueprint $table) {
            $table->dropColumn('arrived_at');
        });
    }
};
