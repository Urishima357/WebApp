<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('booking_settings', function (Blueprint $table) {
            $table->id();
            $table->time('open_time')->default('09:00:00');
            $table->time('close_time')->default('22:00:00');
            $table->unsignedSmallInteger('slot_minutes')->default(60);
            $table->unsignedSmallInteger('quota_per_slot')->default(2);
            $table->foreignId('updated_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->timestamps();
        });

        Schema::create('bookings', function (Blueprint $table) {
            $table->id();
            $table->string('booking_number', 30)->unique();
            $table->foreignId('customer_account_id')->constrained('customer_accounts')->restrictOnDelete();
            $table->date('slot_date');
            $table->time('slot_time');
            $table->string('status', 16)->default('booked');
            $table->string('plate', 20);
            $table->string('vehicle_model', 120);
            $table->unsignedSmallInteger('vehicle_year')->nullable();
            $table->text('complaint');
            $table->text('cancel_reason')->nullable();
            $table->timestamp('cancelled_at')->nullable();
            $table->timestamps();
            $table->index(['slot_date', 'slot_time', 'status']);
            $table->index(['customer_account_id', 'slot_date']);
        });

        $now = now();
        DB::table('booking_settings')->insert([
            'id' => 1,
            'open_time' => '09:00:00',
            'close_time' => '22:00:00',
            'slot_minutes' => 60,
            'quota_per_slot' => 2,
            'created_at' => $now,
            'updated_at' => $now,
        ]);
    }

    public function down(): void
    {
        Schema::dropIfExists('bookings');
        Schema::dropIfExists('booking_settings');
    }
};
