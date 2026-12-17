<?php

namespace App\Modules\Member\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class PayrollDeductionItem extends Model
{
    protected $table = 'payroll_deduction_items';

    protected $fillable = [
        'payroll_deduction_id',
        'member_id',
        'member_bill_id',
        'employee_no_snapshot',
        'member_name_snapshot',
        'department_name_snapshot',
        'amount',
        'status',
        'paid_at',
    ];

    protected function casts(): array
    {
        return [
            'amount' => 'integer',
            'paid_at' => 'datetime',
        ];
    }

    public function batch(): BelongsTo
    {
        return $this->belongsTo(PayrollDeduction::class, 'payroll_deduction_id');
    }

    public function member(): BelongsTo
    {
        return $this->belongsTo(Member::class, 'member_id');
    }

    public function bill(): BelongsTo
    {
        return $this->belongsTo(MemberBill::class, 'member_bill_id');
    }
}