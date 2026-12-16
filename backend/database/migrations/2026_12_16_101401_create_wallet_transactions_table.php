<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('wallet_transactions')) {
            Schema::create('wallet_transactions', function (Blueprint $table) {
                $table->id();
                $table->foreignId('tenant_id')->constrained('tenants')->cascadeOnDelete();
                $table->foreignId('outlet_id')->nullable()->constrained('outlets')->nullOnDelete();
                $table->foreignId('member_id')->constrained('members')->restrictOnDelete();
                $table->string('type', 30); // topup, payment, refund, adjustment, reversal
                $table->bigInteger('amount'); // Bertanda (+ masuk, - keluar)
                $table->bigInteger('balance_after');
                $table->foreignId('sale_id')->nullable()->constrained('sales')->restrictOnDelete();
                $table->foreignId('payment_method_id')->nullable()->constrained('payment_methods')->nullOnDelete();
                $table->string('reference', 100)->nullable();
                $table->text('note')->nullable();
                $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
                $table->timestampTz('created_at')->useCurrent();

                $table->index(['member_id', 'created_at']);
                $table->index(['tenant_id', 'created_at']);
                $table->index('sale_id');
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('wallet_transactions');
    }
};