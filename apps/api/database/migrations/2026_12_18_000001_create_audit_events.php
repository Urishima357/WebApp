<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('audit_events', function (Blueprint $table) {
            $table->id();
            $table->foreignId('actor_id')->nullable()->constrained('users')->restrictOnDelete();
            $table->string('module', 64);
            $table->string('action', 100);
            $table->string('object_id', 100);
            $table->string('document', 100)->nullable()->index();
            $table->json('before_data')->nullable();
            $table->json('after_data')->nullable();
            $table->text('reason')->nullable();
            $table->dateTime('recorded_at')->index();
            $table->index(['module', 'object_id']);
            $table->index(['actor_id', 'recorded_at']);
        });
    }

    public function down(): void
    {
        throw new RuntimeException('Riwayat audit tidak dihapus otomatis. Pulihkan cadangan bila diperlukan.');
    }
};
