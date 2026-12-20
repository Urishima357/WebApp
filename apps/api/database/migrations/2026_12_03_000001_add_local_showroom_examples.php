<?php

use Illuminate\Database\Migrations\Migration;

// Keep the historical migration ID, but never seed or delete reference cards during setup.
return new class extends Migration
{
    public function up(): void {}

    public function down(): void {}
};
