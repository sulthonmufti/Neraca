<?php

namespace App\Modules\Member\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Member\Models\CreditTransaction;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberBill;
use App\Modules\Member\Models\PayrollDeduction;
use App\Modules\Member\Services\GenerateMemberBillsService;
use App\Modules\Member\Services\PayMemberCreditService;
use App\Modules\Member\Services\PayrollDeductionService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class MemberCreditController extends Controller
{
    public function payCredit(Request $request, int $id, PayMemberCreditService $service): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'outlet_id' => 'nullable|integer|exists:outlets,id',
            'payment_method_id' => 'required|integer|exists:payment_methods,id',
            'amount' => 'required|integer|min:1',
            'bill_id' => 'nullable|integer|exists:member_bills,id',
            'reference' => 'nullable|string|max:100',
            'note' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pelunasan kasbon gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $tx = $service->execute($id, $validator->validated(), $user->id, $user->tenant_id);
            $member = Member::with(['memberType', 'department', 'wallet'])
                ->where('tenant_id', $user->tenant_id)
                ->find($id);

            return response()->json([
                'success' => true,
                'message' => 'Pelunasan kasbon berhasil dicatat',
                'data' => [
                    'transaction' => $tx,
                    'member' => $member,
                ],
            ], 201);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }

    public function creditTransactions(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $member = Member::with('wallet')
            ->where('tenant_id', $tenantId)
            ->findOrFail($id);

        $transactions = CreditTransaction::with([
            'paymentMethod:id,name,type',
            'creator:id,name',
            'sale:id,receipt_no',
            'bill:id,bill_no',
        ])
            ->where('tenant_id', $tenantId)
            ->where('member_id', $member->id)
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        $openBills = MemberBill::where('tenant_id', $tenantId)
            ->where('member_id', $member->id)
            ->whereIn('status', ['unpaid', 'partial'])
            ->orderByRaw('due_date ASC NULLS LAST')
            ->orderBy('id')
            ->get();

        $creditLimit = (int) $member->credit_limit;
        $creditUsed = (int) ($member->wallet?->credit_used ?? 0);

        return response()->json([
            'success' => true,
            'data' => [
                'credit_limit' => $creditLimit,
                'credit_used' => $creditUsed,
                'credit_available' => max(0, $creditLimit - $creditUsed),
                'wallet_balance' => (int) ($member->wallet?->balance ?? 0),
                'open_bills' => $openBills,
                'transactions' => $transactions,
            ],
        ]);
    }

    public function listBills(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $status = $request->query('status');
        $memberId = $request->query('member_id');
        $departmentId = $request->query('department_id');
        $search = trim((string) $request->query('search', ''));

        $bills = MemberBill::with(['member.department', 'member.wallet'])
            ->where('tenant_id', $tenantId)
            ->when($status && $status !== 'all', fn ($q) => $q->where('status', $status))
            ->when($memberId, fn ($q) => $q->where('member_id', $memberId))
            ->when($departmentId, fn ($q) => $q->whereHas('member', fn ($mq) => $mq->where('department_id', $departmentId)))
            ->when($search !== '', function ($q) use ($search) {
                $q->where(function ($sub) use ($search) {
                    $sub->where('bill_no', 'ilike', "%{$search}%")
                        ->orWhereHas('member', fn ($mq) => $mq->where('name', 'ilike', "%{$search}%")
                            ->orWhere('member_no', 'ilike', "%{$search}%")
                            ->orWhere('employee_no', 'ilike', "%{$search}%"));
                });
            })
            ->orderByDesc('id')
            ->get();

        $totalBilled = (int) $bills->sum('total');
        $totalPaid = (int) $bills->sum('paid');
        $totalOutstanding = (int) $bills->sum(fn ($b) => max(0, (int) $b->total - (int) $b->paid));
        $unpaidCount = $bills->whereIn('status', ['unpaid', 'partial'])->count();

        return response()->json([
            'success' => true,
            'data' => $bills,
            'summary' => [
                'total_billed' => $totalBilled,
                'total_paid' => $totalPaid,
                'total_outstanding' => $totalOutstanding,
                'unpaid_count' => $unpaidCount,
            ],
        ]);
    }

    public function generateBills(Request $request, GenerateMemberBillsService $service): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'period_start' => 'required|date_format:Y-m-d',
            'period_end' => 'required|date_format:Y-m-d|after_or_equal:period_start',
            'due_date' => 'nullable|date_format:Y-m-d|after_or_equal:period_end',
            'department_id' => 'nullable|integer|exists:departments,id',
            'member_id' => 'nullable|integer|exists:members,id',
            'note' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi generate tagihan gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $user = $request->user();
        $result = $service->execute($validator->validated(), $user->id, $user->tenant_id);

        return response()->json([
            'success' => true,
            'message' => $result['bills_created'] > 0
                ? "Berhasil membuat {$result['bills_created']} tagihan kasbon."
                : 'Tidak ada kasbon baru yang perlu ditagihkan pada periode tersebut.',
            'data' => $result,
        ]);
    }

    public function listPayrollBatches(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $batches = PayrollDeduction::with(['creator:id,name'])
            ->withCount('items')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'success' => true,
            'data' => $batches,
        ]);
    }

    public function showPayrollBatch(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $batch = PayrollDeduction::with([
            'creator:id,name',
            'items.member:id,member_no,name,employee_no',
        ])
            ->where('tenant_id', $tenantId)
            ->findOrFail($id);

        return response()->json([
            'success' => true,
            'data' => $batch,
        ]);
    }

    public function createPayrollBatch(Request $request, PayrollDeductionService $service): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'period' => ['required', 'regex:/^\d{4}-(0[1-9]|1[0-2])$/'],
            'department_id' => 'nullable|integer|exists:departments,id',
            'include_unbilled' => 'nullable|boolean',
            'note' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi batch potong gaji gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $result = $service->createBatch($validator->validated(), $user->id, $user->tenant_id);

            return response()->json([
                'success' => true,
                'message' => 'Batch potong gaji berhasil dibuat.',
                'data' => $result,
            ], 201);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }

    public function markPayrollExported(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $batch = PayrollDeduction::where('tenant_id', $tenantId)->findOrFail($id);

        if ($batch->status !== 'paid') {
            $batch->update([
                'status' => 'exported',
                'exported_at' => now(),
            ]);
        } elseif (!$batch->exported_at) {
            $batch->update(['exported_at' => now()]);
        }

        return response()->json([
            'success' => true,
            'message' => 'Status ekspor batch diperbarui.',
            'data' => $batch->fresh(),
        ]);
    }

    public function payPayrollBatch(Request $request, int $id, PayrollDeductionService $service): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'outlet_id' => 'nullable|integer|exists:outlets,id',
            'payment_method_id' => 'required|integer|exists:payment_methods,id',
            'reference' => 'nullable|string|max:100',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pelunasan batch gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $result = $service->payBatch($id, $validator->validated(), $user->id, $user->tenant_id);

            return response()->json([
                'success' => true,
                'message' => 'Batch potong gaji berhasil ditandai lunas.',
                'data' => $result,
            ]);
        } catch (HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }

    public function destroyPayrollBatch(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $batch = PayrollDeduction::where('tenant_id', $tenantId)->findOrFail($id);

        if ($batch->status === 'paid') {
            return response()->json([
                'success' => false,
                'message' => 'Batch yang sudah lunas tidak dapat dihapus.',
            ], 422);
        }

        $batch->delete();

        return response()->json([
            'success' => true,
            'message' => 'Batch potong gaji berhasil dihapus.',
        ]);
    }
}