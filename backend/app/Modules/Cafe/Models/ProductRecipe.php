<?php

namespace App\Modules\Cafe\Models;

use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Core\Traits\BelongsToTenant;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class ProductRecipe extends Model
{
    use BelongsToTenant;

    protected $table = 'product_recipes';

    protected $fillable = [
        'tenant_id',
        'variant_id',
        'yield_qty',
        'note',
        'is_active',
    ];

    protected $casts = [
        'yield_qty' => 'decimal:3',
        'is_active' => 'boolean',
    ];

    public function variant(): BelongsTo
    {
        return $this->belongsTo(ProductVariant::class, 'variant_id');
    }

    public function items(): HasMany
    {
        return $this->hasMany(RecipeItem::class, 'recipe_id')->orderBy('id');
    }
}