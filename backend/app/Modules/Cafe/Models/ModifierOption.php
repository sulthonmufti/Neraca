<?php

namespace App\Modules\Cafe\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ModifierOption extends Model
{
    protected $table = 'modifier_options';

    protected $fillable = [
        'modifier_group_id',
        'name',
        'price_delta',
        'is_default',
        'sort_order',
        'is_active',
    ];

    protected $casts = [
        'price_delta' => 'integer',
        'is_default' => 'boolean',
        'sort_order' => 'integer',
        'is_active' => 'boolean',
    ];

    public function group(): BelongsTo
    {
        return $this->belongsTo(ModifierGroup::class, 'modifier_group_id');
    }
}