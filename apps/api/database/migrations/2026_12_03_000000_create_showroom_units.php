<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('showroom_units', function (Blueprint $table) {
            $table->id();
            $table->string('brand', 60);
            $table->string('model', 100);
            $table->unsignedSmallInteger('year');
            $table->string('color', 60);
            $table->unsignedInteger('odometer');
            $table->unsignedInteger('price');
            $table->string('status', 16)->default('draft');
            $table->text('condition_notes');
            $table->string('photo_path')->nullable();
            $table->string('demo_key', 24)->nullable()->unique();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('showroom_units');
    }
};
