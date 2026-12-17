<?php

namespace App\Modules\Member\Models;

use App\Models\User;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class PayrollDeduction extends Model
{
    protected $table = 'payroll_deductions';

    protected $fillable = [
        'tenant_id',
        'batch_no',
        'period',
        'status',
        'total',
        'note',
        'exported_at',
        'paid_at',
        'created_by',
    ];

    protected function casts(): array
    {
        return [
            'total' => 'integer',
            'exported_at' => 'datetime',
            'paid_at' => 'datetime',
        ];
    }

    public function items(): HasMany
    {
        return $this->hasMany(PayrollDeductionItem::class, 'payroll_deduction_id');
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }
}