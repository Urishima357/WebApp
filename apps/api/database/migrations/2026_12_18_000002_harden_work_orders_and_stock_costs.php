<?php

use App\Modules\Workshop\PilotTransferReference;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        $this->alterSchema(function () {
            $this->changeCosts(true);
            Schema::table('work_orders', function (Blueprint $t) {
                $t->unsignedBigInteger('revision')->default(1);
                $t->boolean('requires_revision')->default(false);
                $t->boolean('estimate_adjustment_required')->default(false);
            });
            Schema::table('stock_movements', function (Blueprint $t) {
                $t->foreignId('reverses_movement_id')->nullable()->constrained('stock_movements')->restrictOnDelete();
                $t->text('reason')->nullable();
                $t->index(['work_order_id', 'kind', 'catalog_id'], 'stock_movements_work_kind_catalog_index');
            });
            Schema::create('work_commands', function (Blueprint $t) {
                $t->id();
                $t->foreignId('work_order_id')->constrained()->restrictOnDelete();
                $t->foreignId('user_id')->constrained()->restrictOnDelete();
                $t->string('action', 16);
                $t->string('command_key', 36);
                $t->char('fingerprint', 64);
                $t->text('reason')->nullable();
                $t->json('result');
                $t->timestamp('created_at');
                $t->unique(['work_order_id', 'action', 'command_key'], 'work_commands_scope_key_unique');
            });
            Schema::create('work_transfer_references', function (Blueprint $t) {
                $t->char('reference_key', 64)->primary();
                $t->foreignId('work_order_id')->constrained()->restrictOnDelete();
            });

            // Keep prior invoices immutable, even if some already share a reference.
            // One reservation suffices to prevent new invoices from reusing each reference.
            DB::table('invoices')->where('method', 'transfer')->whereNotNull('reference')
                ->select('id', 'work_order_id', 'reference')->chunkById(500, function ($invoices) {
                    $references = [];
                    foreach ($invoices as $invoice) {
                        $key = PilotTransferReference::key($invoice->reference);
                        if ($key !== null) {
                            $references[$key] ??= ['reference_key' => $key, 'work_order_id' => $invoice->work_order_id];
                        }
                    }
                    if ($references) {
                        DB::table('work_transfer_references')->insertOrIgnore(array_values($references));
                    }
                });
        });
    }

    public function down(): void
    {
        $this->alterSchema(function () {
            // The prior schema cannot represent fractional modal or the new WO history.
            if (DB::table('work_orders')->where('revision', '>', 1)->exists()) {
                throw new RuntimeException('Rollback akan menghapus riwayat revisi WO. Gunakan pemulihan dari backup.');
            }
            foreach (['catalog' => 'average_cost', 'stock_movements' => 'unit_cost'] as $table => $column) {
                $cast = DB::getDriverName() === 'sqlite' ? 'INTEGER' : 'UNSIGNED';
                $fraction = DB::getDriverName() === 'sqlite' ? "CAST($column AS NUMERIC)" : $column;
                if (DB::table($table)->whereRaw("$fraction <> CAST($column AS $cast) OR $fraction > 4294967295")->exists()) {
                    throw new RuntimeException('Rollback akan mengurangi presisi harga modal. Gunakan pemulihan dari backup.');
                }
            }

            Schema::dropIfExists('work_transfer_references');
            Schema::dropIfExists('work_commands');
            Schema::table('stock_movements', function (Blueprint $t) {
                $t->dropForeign(['reverses_movement_id']);
                $t->dropIndex('stock_movements_work_kind_catalog_index');
                $t->dropColumn(['reverses_movement_id', 'reason']);
            });
            Schema::table('work_orders', function (Blueprint $t) {
                $t->dropColumn(['revision', 'requires_revision', 'estimate_adjustment_required']);
            });
            $this->changeCosts(false);
        });
    }

    private function changeCosts(bool $precise): void
    {
        $sqlite = DB::getDriverName() === 'sqlite';
        foreach (['catalog' => 'average_cost', 'stock_movements' => 'unit_cost'] as $table => $column) {
            Schema::table($table, function (Blueprint $t) use ($table, $column, $sqlite, $precise) {
                if ($precise) {
                    // SQLite NUMERIC affinity converts fractional values to binary floating point.
                    $definition = $sqlite ? $t->string($column, 21) : $t->decimal($column, 20, 4)->unsigned();
                } else {
                    $definition = $t->unsignedInteger($column);
                }
                if ($table === 'catalog') {
                    $definition->default($precise ? '0.0000' : 0);
                }
                $definition->change();
            });
        }
    }

    private function alterSchema(callable $action): void
    {
        if (DB::getDriverName() !== 'sqlite') {
            $action();
            return;
        }

        // SQLite rebuilds altered tables. Switch FK enforcement off before the DDL transaction,
        // then validate the entire schema before committing. This retains existing references.
        Schema::withoutForeignKeyConstraints(function () use ($action) {
            DB::transaction(function () use ($action) {
                $action();
                if (DB::select('PRAGMA foreign_key_check') !== []) {
                    throw new RuntimeException('Relasi data tidak valid setelah perubahan skema WO.');
                }
            });
        });
    }
};
