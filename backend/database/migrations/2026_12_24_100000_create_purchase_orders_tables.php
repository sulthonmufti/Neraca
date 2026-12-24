<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        //Tambah kolom term_days (tempo pembayaran dalam hari) pada suppliers
        if (Schema::hasTable('suppliers') && !Schema::hasColumn('suppliers', 'term_days')) {
            Schema::table('suppliers', function (Blueprint $table) {
                $table->unsignedInteger('term_days')->default(0)->after('address');
            });
        }

        //Counter Nomor PO Atomik Harian per Outlet
        if (!Schema::hasTable('purchase_order_counters')) {
            Schema::create('purchase_order_counters', function (Blueprint $table) {
                $table->id();
                $table->foreignId('outlet_id')->constrained('outlets')->restrictOnDelete();
                $table->date('counter_date');
                $table->unsignedBigInteger('last_number')->default(0);
                $table->timestampsTz();

                $table->unique(['outlet_id', 'counter_date']);
            });
        }

        //Header Purchase Orders
        if (!Schema::hasTable('purchase_orders')) {
            Schema::create('purchase_orders', function (Blueprint $table) {
                $table->id();
                $table->foreignId('tenant_id')->constrained('tenants')->cascadeOnDelete();
                $table->foreignId('outlet_id')->constrained('outlets')->restrictOnDelete();
                $table->foreignId('supplier_id')->constrained('suppliers')->restrictOnDelete();
                $table->string('po_no', 50);
                $table->string('status', 20)->default('draft'); // draft, ordered, partial, received, cancelled
                $table->date('order_date');
                $table->date('expected_date')->nullable();
                $table->bigInteger('total_cost')->default(0);
                $table->text('note')->nullable();
                $table->timestampTz('ordered_at')->nullable();
                $table->timestampTz('cancelled_at')->nullable();
                $table->string('cancel_reason', 255)->nullable();
                $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
                $table->timestampsTz();

                $table->unique(['outlet_id', 'po_no']);
                $table->index(['tenant_id', 'outlet_id', 'status']);
                $table->index('supplier_id');
            });

            DB::statement('ALTER TABLE purchase_orders ADD CONSTRAINT chk_purchase_orders_total_non_negative CHECK (total_cost >= 0)');
        }

        //Detail Item Purchase Orders
        if (!Schema::hasTable('purchase_order_items')) {
            Schema::create('purchase_order_items', function (Blueprint $table) {
                $table->id();
                $table->foreignId('purchase_order_id')->constrained('purchase_orders')->cascadeOnDelete();
                $table->foreignId('variant_id')->constrained('product_variants')->restrictOnDelete();
                $table->foreignId('unit_id')->constrained('units')->restrictOnDelete();
                $table->decimal('qty_ordered', 14, 3);
                $table->decimal('qty_received', 14, 3)->default(0);
                $table->decimal('conversion_factor', 14, 3)->default(1);
                $table->bigInteger('unit_cost');
                $table->bigInteger('line_total');
                $table->timestampsTz();

                $table->index('purchase_order_id');
                $table->index('variant_id');
            });

            DB::statement('ALTER TABLE purchase_order_items ADD CONSTRAINT chk_po_items_qty_ordered_positive CHECK (qty_ordered > 0)');
            DB::statement('ALTER TABLE purchase_order_items ADD CONSTRAINT chk_po_items_qty_received_non_negative CHECK (qty_received >= 0)');
            DB::statement('ALTER TABLE purchase_order_items ADD CONSTRAINT chk_po_items_unit_cost_non_negative CHECK (unit_cost >= 0)');
        }

        //Hubungkan goods_receipts & goods_receipt_items ke PO (nullable agar penerimaan langsung tetap jalan)
        if (Schema::hasTable('goods_receipts') && !Schema::hasColumn('goods_receipts', 'purchase_order_id')) {
            Schema::table('goods_receipts', function (Blueprint $table) {
                $table->foreignId('purchase_order_id')
                    ->nullable()
                    ->after('supplier_id')
                    ->constrained('purchase_orders')
                    ->restrictOnDelete();
                $table->index('purchase_order_id');
            });
        }

        if (Schema::hasTable('goods_receipt_items') && !Schema::hasColumn('goods_receipt_items', 'purchase_order_item_id')) {
            Schema::table('goods_receipt_items', function (Blueprint $table) {
                $table->foreignId('purchase_order_item_id')
                    ->nullable()
                    ->after('goods_receipt_id')
                    ->constrained('purchase_order_items')
                    ->restrictOnDelete();
                $table->index('purchase_order_item_id');
            });
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('goods_receipt_items') && Schema::hasColumn('goods_receipt_items', 'purchase_order_item_id')) {
            Schema::table('goods_receipt_items', function (Blueprint $table) {
                $table->dropConstrainedForeignId('purchase_order_item_id');
            });
        }

        if (Schema::hasTable('goods_receipts') && Schema::hasColumn('goods_receipts', 'purchase_order_id')) {
            Schema::table('goods_receipts', function (Blueprint $table) {
                $table->dropConstrainedForeignId('purchase_order_id');
            });
        }

        Schema::dropIfExists('purchase_order_items');
        Schema::dropIfExists('purchase_orders');
        Schema::dropIfExists('purchase_order_counters');

        if (Schema::hasTable('suppliers') && Schema::hasColumn('suppliers', 'term_days')) {
            Schema::table('suppliers', function (Blueprint $table) {
                $table->dropColumn('term_days');
            });
        }
    }
};