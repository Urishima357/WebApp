<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (!app()->environment('local') || DB::getDatabaseName() !== 'garasi_hobby_pilot') {
            return;
        }

        DB::table('showroom_units')->insertOrIgnore(array_map(function (array $unit) {
            [$key, $brand, $model, $year, $color, $km, $price] = $unit;

            return [
                'demo_key' => $key, 'brand' => $brand, 'model' => $model, 'year' => $year,
                'color' => $color, 'odometer' => $km, 'price' => $price, 'status' => 'draft',
                'condition_notes' => 'Contoh untuk mencoba katalog. Kondisi unit belum diperiksa dan unit ini tidak dijual.',
                'created_at' => now(), 'updated_at' => now(),
            ];
        }, [
            ['demo-beat', 'Honda', 'BeAT', 2023, 'Hitam', 11200, 15750000],
            ['demo-nmax', 'Yamaha', 'NMAX 155', 2022, 'Abu-abu', 18600, 23750000],
            ['demo-scoopy', 'Honda', 'Scoopy', 2024, 'Krem', 8400, 19100000],
        ]));
    }

    public function down(): void
    {
        DB::table('showroom_units')->whereIn('demo_key', ['demo-beat', 'demo-nmax', 'demo-scoopy'])->delete();
    }
};
