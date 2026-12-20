<?php

namespace App\Modules\Inventory;

use Brick\Math\BigDecimal;
use Brick\Math\RoundingMode;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class PilotInventory
{
    private const SCALE = 4;
    private const MAX_BALANCE = 100000000;

    public function lockItems(array $ids): Collection
    {
        return DB::table('catalog')->whereIn('id', $ids)->orderBy('id')->lockForUpdate()->get()->keyBy('id');
    }

    public function unitCost(int $packageCost, int $unitsPerPackage): string
    {
        abort_if($packageCost < 0 || $unitsPerPackage < 1, 422, 'Harga dan konversi kemasan tidak valid.');
        return (string) BigDecimal::of($packageCost)->dividedBy($unitsPerPackage, self::SCALE, RoundingMode::HalfUp);
    }

    /** $cost is the total inbound value, not its rounded per-unit cost. */
    public function inboundCost(object $item, int $quantity, int|string|BigDecimal $cost): string
    {
        abort_if($quantity <= 0, 422, 'Jumlah barang masuk harus lebih dari nol.');
        $cost = BigDecimal::of($cost);
        abort_if($cost->isNegative(), 422, 'Nilai barang masuk tidak boleh negatif.');
        $balance = $this->balanceAfter($item, $quantity);
        $value = BigDecimal::of($item->average_cost)->multipliedBy((int) $item->balance)->plus($cost);

        return (string) $value->dividedBy($balance, self::SCALE, RoundingMode::HalfUp);
    }

    public function move(
        object $item,
        int $quantity,
        int|string|BigDecimal $cost,
        array $reference,
        int|string|BigDecimal|null $average = null,
    ): void {
        abort_if($quantity === 0, 422, 'Jumlah mutasi stok tidak boleh nol.');
        $newBalance = $this->balanceAfter($item, $quantity);
        $unitCost = $this->storedCost($cost);
        $newAverage = $this->storedCost($average ?? $item->average_cost);

        DB::table('catalog')->where('id', $item->id)->update([
            'balance' => $newBalance,
            'average_cost' => $newAverage,
        ]);
        DB::table('stock_movements')->insert([
            ...$reference,
            'catalog_id' => $item->id,
            'quantity' => $quantity,
            'unit_cost' => $unitCost,
            'created_at' => now(),
        ]);

        $item->balance = $newBalance;
        $item->average_cost = $newAverage;
    }

    private function balanceAfter(object $item, int $quantity): int
    {
        $balance = (int) $item->balance + $quantity;
        abort_if($balance < 0 || $balance > self::MAX_BALANCE, 409, 'Perubahan melebihi batas saldo stok.');
        return $balance;
    }

    private function storedCost(int|string|BigDecimal $value): string
    {
        $cost = BigDecimal::of($value)->toScale(self::SCALE, RoundingMode::HalfUp);
        abort_if($cost->isNegative() || $cost->isGreaterThan('9999999999999999.9999'), 409, 'Harga modal di luar batas penyimpanan.');
        return (string) $cost;
    }
}
