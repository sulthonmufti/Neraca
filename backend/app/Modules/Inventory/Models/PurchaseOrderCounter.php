<?php

namespace App\Modules\Inventory\Models;

use Illuminate\Database\Eloquent\Model;

class PurchaseOrderCounter extends Model
{
    protected $table = 'purchase_order_counters';

    protected $fillable = [
        'outlet_id',
        'counter_date',
        'last_number',
    ];
}