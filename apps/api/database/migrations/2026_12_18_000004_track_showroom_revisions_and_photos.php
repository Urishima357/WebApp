<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('showroom_units', function (Blueprint $table) {
            $table->unsignedInteger('revision')->default(1);
            $table->string('inventory_code', 40)->nullable();
            $table->unsignedBigInteger('request_actor_id')->nullable();
            $table->uuid('request_id')->nullable();
            $table->char('request_hash', 64)->nullable();
            $table->string('photo_right_path')->nullable();
            $table->string('photo_left_path')->nullable();
            $table->unique('inventory_code', 'showroom_inventory_code_unique');
            $table->unique(['request_actor_id', 'request_id'], 'showroom_request_id_unique');
            $table->index(['status', 'id'], 'showroom_status_id_index');
            $table->index(['brand', 'id'], 'showroom_brand_id_index');
            $table->index(['price', 'id'], 'showroom_price_id_index');
        });

        // Preserve the records and statuses; give pre-existing real units deterministic codes.
        DB::table('showroom_units')->select('id')->whereNull('demo_key')->chunkById(200, function ($units) {
            foreach ($units as $unit) {
                DB::table('showroom_units')->where('id', $unit->id)->update([
                    'inventory_code' => sprintf('SHR-%06d', $unit->id),
                ]);
            }
        });
    }

    public function down(): void
    {
        Schema::table('showroom_units', function (Blueprint $table) {
            $table->dropUnique('showroom_inventory_code_unique');
            $table->dropUnique('showroom_request_id_unique');
            $table->dropIndex('showroom_status_id_index');
            $table->dropIndex('showroom_brand_id_index');
            $table->dropIndex('showroom_price_id_index');
        });
        Schema::table('showroom_units', function (Blueprint $table) {
            $table->dropColumn(['revision', 'inventory_code', 'request_actor_id', 'request_id', 'request_hash', 'photo_right_path', 'photo_left_path']);
        });
    }
};
