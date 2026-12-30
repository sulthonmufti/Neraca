<?php

namespace App\Modules\Cafe\Models;

use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Catalog\Models\Unit;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class RecipeItem extends Model
{
    protected $table = 'recipe_items';

    protected $fillable = [
        'recipe_id',
        'ingredient_variant_id',
        'unit_id',
        'qty',
        'waste_percent',
        'note',
    ];

    protected $casts = [
        'qty' => 'decimal:3',
        'waste_percent' => 'decimal:2',
    ];

    public function recipe(): BelongsTo
    {
        return $this->belongsTo(ProductRecipe::class, 'recipe_id');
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