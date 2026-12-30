<?php

namespace App\Modules\Cafe\Models;

use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Catalog\Models\Unit;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ModifierOptionIngredient extends Model
{
    protected $table = 'modifier_option_ingredients';

    protected $fillable = [
        'modifier_option_id',
        'ingredient_variant_id',
        'unit_id',
        'qty',
        'waste_percent',
    ];

    protected $casts = [
        'qty' => 'decimal:3',
        'waste_percent' => 'decimal:2',
    ];

    public function modifierOption(): BelongsTo
    {
        return $this->belongsTo(ModifierOption::class, 'modifier_option_id');
    }

    public function ingredientVariant(): BelongsTo
    {
        return $this->belongsTo(ProductVariant::class, 'ingredient_variant_id');
    }

    public function unit(): BelongsTo
    {
        return $this->belongsTo(Unit::class, 'unit_id');
    }
}