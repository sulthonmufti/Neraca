<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('product_recipes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('tenant_id')->constrained('tenants')->restrictOnDelete();
            $table->foreignId('variant_id')->constrained('product_variants')->cascadeOnDelete();
            $table->decimal('yield_qty', 14, 3)->default(1);
            $table->text('note')->nullable();
            $table->boolean('is_active')->default(true);
            $table->timestampsTz();

            $table->unique(['tenant_id', 'variant_id']);
            $table->index(['tenant_id', 'is_active']);
        });

        Schema::create('recipe_items', function (Blueprint $table) {
            $table->id();
            $table->foreignId('recipe_id')->constrained('product_recipes')->cascadeOnDelete();
            $table->foreignId('ingredient_variant_id')->constrained('product_variants')->restrictOnDelete();
            $table->foreignId('unit_id')->constrained('units')->restrictOnDelete();
            $table->decimal('qty', 14, 3);
            $table->decimal('waste_percent', 5, 2)->default(0);
            $table->string('note', 255)->nullable();
            $table->timestampsTz();

            $table->index('recipe_id');
            $table->index('ingredient_variant_id');
        });

        Schema::create('modifier_option_ingredients', function (Blueprint $table) {
            $table->id();
            $table->foreignId('modifier_option_id')->constrained('modifier_options')->cascadeOnDelete();
            $table->foreignId('ingredient_variant_id')->constrained('product_variants')->restrictOnDelete();
            $table->foreignId('unit_id')->constrained('units')->restrictOnDelete();
            $table->decimal('qty', 14, 3);
            $table->decimal('waste_percent', 5, 2)->default(0);
            $table->timestampsTz();

            $table->index('modifier_option_id');
            $table->index('ingredient_variant_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('modifier_option_ingredients');
        Schema::dropIfExists('recipe_items');
        Schema::dropIfExists('product_recipes');
    }
};