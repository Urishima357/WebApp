<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('expenses', function (Blueprint $table) {
            $table->id();
            $table->uuid('request_id')->unique();
            $table->foreignId('created_by')->constrained('users')->restrictOnDelete();
            $table->date('paid_on')->index();
            $table->string('category', 16);
            $table->string('description', 1200);
            $table->unsignedBigInteger('amount');
            $table->string('reference', 80)->nullable();
            $table->dateTime('created_at');
            $table->dateTime('voided_at')->nullable();
            $table->foreignId('voided_by')->nullable()->constrained('users')->restrictOnDelete();
            $table->string('void_reason', 1200)->nullable();
            $table->index(['category', 'paid_on']);
            $table->index(['voided_at', 'paid_on']);
        });
    }

    public function down(): void
    {
        // Expense history cannot safely be removed by a schema rollback.
        throw new RuntimeException('Pulihkan cadangan yang sesuai untuk kembali ke versi sebelum pencatatan pengeluaran.');
    }
};
