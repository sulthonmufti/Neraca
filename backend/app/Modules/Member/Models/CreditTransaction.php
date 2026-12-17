<?php

namespace App\Modules\Member\Models;

use App\Models\User;
use App\Modules\Core\Models\Outlet;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Sales\Models\Sale;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class CreditTransaction extends Model
{
    protected $table = 'credit_transactions';

    public $timestamps = false;

    protected $fillable = [
        'tenant_id',
        'outlet_id',
        'member_id',
        'type',
        'amount',
        'balance_after',
        'sale_id',
        'bill_id',
        'payment_method_id',
        'due_date',
        'reference',
        'note',
        'created_by',
        'created_at',
    ];

    protected function casts(): array
    {
        return [
            'amount' => 'integer',
            'balance_after' => 'integer',
            'due_date' => 'date:Y-m-d',
            'created_at' => 'datetime',
        ];
    }

    public function member(): BelongsTo
    {
        return $this->belongsTo(Member::class, 'member_id');
    }

    public function outlet(): BelongsTo
    {
        return $this->belongsTo(Outlet::class, 'outlet_id');
    }

    public function sale(): BelongsTo
    {
        return $this->belongsTo(Sale::class, 'sale_id');
    }

    public function bill(): BelongsTo
    {
        return $this->belongsTo(MemberBill::class, 'bill_id');
    }

    public function paymentMethod(): BelongsTo
    {
        return $this->belongsTo(PaymentMethod::class, 'payment_method_id');
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}