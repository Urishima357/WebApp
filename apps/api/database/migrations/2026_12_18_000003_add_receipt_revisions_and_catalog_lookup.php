<?php

use App\Modules\Purchasing\ReceiptDraft;
use App\Modules\Workshop\PilotCatalog;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const RECEIPT_COLUMNS = ['number', 'revision', 'reference_key', 'active_reference_key', 'request_digest',
        'cancelled_at', 'cancelled_by', 'cancel_reason'];
    private const LOOKUP_INDEXES = [
        'receipts' => [
            'receipts_reference_lookup' => ['supplier_id', 'reference_key', 'cancelled_at'],
            'receipts_status_lookup' => ['finalized_at', 'cancelled_at', 'id'],
        ],
        'catalog' => [
            'catalog_name_lookup' => ['name', 'id'],
            'catalog_kind_name_lookup' => ['kind', 'name', 'id'],
        ],
        'customers' => [
            'customers_name_lookup' => ['name', 'id'],
            'customers_phone_lookup' => ['phone_key'],
        ],
        'vehicles' => [
            'vehicles_model_lookup' => ['model', 'id'],
            'vehicles_plate_lookup' => ['plate_key'],
        ],
    ];

    public function up(): void
    {
        if (DB::getDriverName() === 'sqlite') {
            DB::transaction($this->prepareSchema(...));
        } else {
            // MySQL commits DDL implicitly; a retry can resume if preparation was interrupted.
            $this->prepareSchema();
        }
    }

    private function prepareSchema(): void
    {
        Schema::whenTableDoesntHaveColumn('receipts', 'number', fn (Blueprint $t) => $t->string('number', 30)->nullable());
        Schema::whenTableDoesntHaveColumn('receipts', 'revision', fn (Blueprint $t) => $t->unsignedBigInteger('revision')->default(1));
        Schema::whenTableDoesntHaveColumn('receipts', 'reference_key', fn (Blueprint $t) => $t->char('reference_key', 64)->nullable());
        Schema::whenTableDoesntHaveColumn('receipts', 'active_reference_key', fn (Blueprint $t) => $t->char('active_reference_key', 64)->nullable());
        Schema::whenTableDoesntHaveColumn('receipts', 'request_digest', fn (Blueprint $t) => $t->char('request_digest', 64)->nullable());
        Schema::whenTableDoesntHaveColumn('receipts', 'cancelled_at', fn (Blueprint $t) => $t->timestamp('cancelled_at')->nullable());
        Schema::whenTableDoesntHaveColumn('receipts', 'cancelled_by', fn (Blueprint $t) => $t->unsignedBigInteger('cancelled_by')->nullable());
        Schema::whenTableDoesntHaveColumn('receipts', 'cancel_reason', fn (Blueprint $t) => $t->text('cancel_reason')->nullable());
        Schema::whenTableDoesntHaveColumn('receipt_lines', 'active', fn (Blueprint $t) => $t->boolean('active')->default(true));
        Schema::whenTableDoesntHaveColumn('customers', 'phone_key', fn (Blueprint $t) => $t->string('phone_key', 32)->nullable());
        Schema::whenTableDoesntHaveColumn('vehicles', 'plate_key', fn (Blueprint $t) => $t->string('plate_key', 20)->nullable());
        if (!Schema::hasTable('catalog_write_locks')) {
            Schema::create('catalog_write_locks', fn (Blueprint $t) => $t->string('scope', 16)->primary());
        }

        foreach (self::LOOKUP_INDEXES as $table => $indexes) {
            foreach ($indexes as $index => $columns) {
                Schema::whenTableDoesntHaveIndex($table, $index, fn (Blueprint $t) => $t->index($columns, $index));
            }
        }
        Schema::whenTableDoesntHaveIndex('receipts', 'receipts_number_unique', fn (Blueprint $t) => $t->unique('number'));
        Schema::whenTableDoesntHaveIndex('receipts', 'receipts_active_reference_unique',
            fn (Blueprint $t) => $t->unique(['supplier_id', 'active_reference_key'], 'receipts_active_reference_unique'));

        DB::transaction(function () {
            DB::table('catalog_write_locks')->insertOrIgnore([['scope' => 'customers'], ['scope' => 'vehicles']]);
            DB::table('customers')->whereNotNull('phone')->select('id', 'phone')->chunkById(500, function ($rows) {
                foreach ($rows as $row) {
                    DB::table('customers')->where('id', $row->id)->update(['phone_key' => PilotCatalog::phoneKey($row->phone)]);
                }
            });
            DB::table('vehicles')->whereNotNull('plate')->select('id', 'plate')->chunkById(500, function ($rows) {
                foreach ($rows as $row) {
                    DB::table('vehicles')->where('id', $row->id)->update(['plate_key' => PilotCatalog::plateKey($row->plate)]);
                }
            });
            $this->backfillReceipts();
        });
    }

    private function backfillReceipts(): void
    {
        DB::table('receipts')->whereNull('number')->chunkById(250, function ($receipts) {
            $lines = DB::table('receipt_lines')->whereIn('receipt_id', $receipts->pluck('id'))
                ->get(['receipt_id', 'catalog_id', 'quantity', 'units_per_package', 'package_cost'])->groupBy('receipt_id');
            foreach ($receipts as $receipt) {
                $key = ReceiptDraft::referenceKey($receipt->reference);
                // Keep all existing documents; the first one reserves the normalized supplier reference.
                $reserved = DB::table('receipts')->where('supplier_id', $receipt->supplier_id)
                    ->where('active_reference_key', $key)->exists();
                DB::table('receipts')->where('id', $receipt->id)->update([
                    // Prior documents had no number. Use an unambiguous legacy series from existing IDs.
                    'number' => 'GR-LEGACY-'.$receipt->id,
                    'reference_key' => $key,
                    'active_reference_key' => $reserved || $receipt->cancelled_at !== null ? null : $key,
                    'request_digest' => ReceiptDraft::digest((int) $receipt->supplier_id, $receipt->reference,
                        ReceiptDraft::lines($lines->get($receipt->id, []))),
                ]);
            }
        });
    }

    public function down(): void
    {
        if (DB::table('receipts')->where('revision', '>', 1)->orWhereNotNull('cancelled_at')
            ->orWhere('number', 'not like', 'GR-LEGACY-%')->exists()) {
            throw new RuntimeException('Rollback akan menghapus nomor atau riwayat penerimaan. Gunakan pemulihan dari backup.');
        }
        foreach (self::LOOKUP_INDEXES as $table => $indexes) {
            Schema::table($table, function (Blueprint $t) use ($indexes) {
                foreach (array_keys($indexes) as $index) {
                    $t->dropIndex($index);
                }
            });
        }
        Schema::table('receipts', function (Blueprint $t) {
            $t->dropUnique('receipts_number_unique');
            $t->dropUnique('receipts_active_reference_unique');
            $t->dropColumn(self::RECEIPT_COLUMNS);
        });
        Schema::table('receipt_lines', fn (Blueprint $t) => $t->dropColumn('active'));
        Schema::table('customers', fn (Blueprint $t) => $t->dropColumn('phone_key'));
        Schema::table('vehicles', fn (Blueprint $t) => $t->dropColumn('plate_key'));
        Schema::dropIfExists('catalog_write_locks');
    }
};
