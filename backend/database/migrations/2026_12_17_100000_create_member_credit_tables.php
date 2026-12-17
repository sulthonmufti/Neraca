<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Tambah CHECK constraint credit_used >= 0 pada member_wallets jika belum ada
        $hasCheck = DB::selectOne(
            "SELECT 1 FROM pg_constraint WHERE conname = 'chk_member_wallets_credit_used_non_negative'"
        );
        if (!$hasCheck) {
            DB::statement(
                'ALTER TABLE member_wallets ADD CONSTRAINT chk_member_wallets_credit_used_non_negative CHECK (credit_used >= 0)'
            );
        }

        // 1. Tagihan Periodik Kasbon (member_bills)
        if (!Schema::hasTable('member_bills')) {
            Schema::create('member_bills', function (Blueprint $table) {
                $table->id();
                $table->foreignId('tenant_id')->constrained('tenants')->cascadeOnDelete();
                $table->string('bill_no', 50);
                $table->foreignId('member_id')->constrained('members')->restrictOnDelete();
                $table->date('period_start');
                $table->date('period_end');
                $table->bigInteger('total');
                $table->bigInteger('paid')->default(0);
                $table->string('status', 20)->default('unpaid'); // unpaid, partial, paid
                $table->date('due_date')->nullable();
                $table->text('note')->nullable();
                $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
                $table->timestampsTz();

                $table->unique(['tenant_id', 'bill_no']);
                $table->index(['tenant_id', 'member_id', 'status']);
                $table->index(['tenant_id', 'period_start', 'period_end']);
            });

            DB::statement('ALTER TABLE member_bills ADD CONSTRAINT chk_member_bills_total_non_negative CHECK (total >= 0)');
            DB::statement('ALTER TABLE member_bills ADD CONSTRAINT chk_member_bills_paid_non_negative CHECK (paid >= 0)');
        }

        // 2. Ledger Kasbon Append-Only (credit_transactions)
        if (!Schema::hasTable('credit_transactions')) {
            Schema::create('credit_transactions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('tenant_id')->constrained('tenants')->cascadeOnDelete();
                $table->foreignId('outlet_id')->nullable()->constrained('outlets')->nullOnDelete();
                $table->foreignId('member_id')->constrained('members')->restrictOnDelete();
                $table->string('type', 30); // charge, payment, refund, reversal, adjustment
                $table->bigInteger('amount'); // Bertanda (+ menambah hutang, - mengurangi hutang)
                $table->bigInteger('balance_after'); // Nilai credit_used setelah mutasi
                $table->foreignId('sale_id')->nullable()->constrained('sales')->restrictOnDelete();
                $table->foreignId('bill_id')->nullable()->constrained('member_bills')->nullOnDelete();
                $table->foreignId('payment_method_id')->nullable()->constrained('payment_methods')->nullOnDelete();
                $table->date('due_date')->nullable();
                $table->string('reference', 100)->nullable();
                $table->text('note')->nullable();
                $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
                $table->timestampTz('created_at')->useCurrent();

                $table->index(['member_id', 'created_at']);
                $table->index(['tenant_id', 'created_at']);
                $table->index('sale_id');
                $table->index('bill_id');
            });
        }

        // 3. Batch Potong Gaji (payroll_deductions)
        if (!Schema::hasTable('payroll_deductions')) {
            Schema::create('payroll_deductions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('tenant_id')->constrained('tenants')->cascadeOnDelete();
                $table->string('batch_no', 50);
                $table->string('period', 7); // YYYY-MM
                $table->string('status', 20)->default('draft'); // draft, exported, paid
                $table->bigInteger('total')->default(0);
                $table->text('note')->nullable();
                $table->timestampTz('exported_at')->nullable();
                $table->timestampTz('paid_at')->nullable();
                $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
                $table->timestampsTz();

                $table->unique(['tenant_id', 'batch_no']);
                $table->index(['tenant_id', 'period']);
            });
        }

        // 4. Rincian Batch Potong Gaji per Member (payroll_deduction_items)
        if (!Schema::hasTable('payroll_deduction_items')) {
            Schema::create('payroll_deduction_items', function (Blueprint $table) {
                $table->id();
                $table->foreignId('payroll_deduction_id')->constrained('payroll_deductions')->cascadeOnDelete();
                $table->foreignId('member_id')->constrained('members')->restrictOnDelete();
                $table->foreignId('member_bill_id')->nullable()->constrained('member_bills')->nullOnDelete();
                $table->string('employee_no_snapshot', 50)->nullable();
                $table->string('member_name_snapshot', 150);
                $table->string('department_name_snapshot', 100)->nullable();
                $table->bigInteger('amount');
                $table->string('status', 20)->default('pending'); // pending, paid
                $table->timestampTz('paid_at')->nullable();
                $table->timestampsTz();

                $table->unique(['payroll_deduction_id', 'member_id']);
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('payroll_deduction_items');
        Schema::dropIfExists('payroll_deductions');
        Schema::dropIfExists('credit_transactions');
        Schema::dropIfExists('member_bills');
        DB::statement('ALTER TABLE member_wallets DROP CONSTRAINT IF EXISTS chk_member_wallets_credit_used_non_negative');
    }
};