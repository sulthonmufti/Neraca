<?php

namespace App\Modules\Member\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Member\Models\Department;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberType;
use App\Modules\Member\Models\MemberWallet;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use App\Modules\Member\Models\WalletTransaction;
use App\Modules\Member\Services\TopUpMemberWalletService;

class MemberController extends Controller
{
    // --- DEPARTMENTS ---
    public function listDepartments(Request $request): JsonResponse
    {
        $departments = Department::where('tenant_id', $request->user()->tenant_id)
            ->orderBy('name')
            ->get();

        return response()->json(['success' => true, 'data' => $departments]);
    }

    public function storeDepartment(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'code' => [
                'required',
                'string',
                'max:30',
                Rule::unique('departments', 'code')->where('tenant_id', $tenantId),
            ],
            'name' => 'required|string|max:100',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'errors' => $validator->errors()], 422);
        }

        $department = Department::create([
            'tenant_id' => $tenantId,
            'code' => $request->input('code'),
            'name' => $request->input('name'),
            'is_active' => true,
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Departemen berhasil ditambahkan',
            'data' => $department,
        ], 201);
    }

    // --- MEMBER TYPES ---
    public function listMemberTypes(Request $request): JsonResponse
    {
        $types = MemberType::where('tenant_id', $request->user()->tenant_id)
            ->orderBy('id')
            ->get();

        return response()->json(['success' => true, 'data' => $types]);
    }

    public function storeMemberType(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:100',
            'discount_percent' => 'nullable|numeric|min:0|max:100',
            'default_credit_limit' => 'nullable|integer|min:0',
            'points_rate' => 'nullable|numeric|min:0',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'errors' => $validator->errors()], 422);
        }

        $type = MemberType::create([
            'tenant_id' => $tenantId,
            'name' => $request->input('name'),
            'discount_percent' => $request->input('discount_percent', 0),
            'default_credit_limit' => $request->input('default_credit_limit', 0),
            'points_rate' => $request->input('points_rate', 0),
            'is_active' => true,
        ]);

        return response()->json([
            'success' => true,
            'message' => 'Tipe member berhasil ditambahkan',
            'data' => $type,
        ], 201);
    }

    // --- MEMBERS ---
    public function index(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $search = $request->query('search');

        $members = Member::with(['memberType', 'department', 'wallet'])
            ->where('tenant_id', $tenantId)
            ->when($search, function ($q) use ($search) {
                $q->where(function ($sub) use ($search) {
                    $sub->where('name', 'ilike', "%{$search}%")
                        ->orWhere('member_no', 'ilike', "%{$search}%")
                        ->orWhere('card_code', 'ilike', "%{$search}%")
                        ->orWhere('phone', 'ilike', "%{$search}%");
                });
            })
            ->orderByDesc('id')
            ->get();

        return response()->json(['success' => true, 'data' => $members]);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $validator = Validator::make($request->all(), [
            'member_no' => [
                'required',
                'string',
                'max:50',
                Rule::unique('members', 'member_no')->where('tenant_id', $tenantId),
            ],
            'member_type_id' => 'required|exists:member_types,id',
            'department_id' => 'nullable|exists:departments,id',
            'employee_no' => 'nullable|string|max:50',
            'name' => 'required|string|max:150',
            'phone' => 'nullable|string|max:30',
            'email' => 'nullable|email|max:100',
            'card_code' => [
                'nullable',
                'string',
                'max:100',
                Rule::unique('members', 'card_code')->where('tenant_id', $tenantId),
            ],
            'credit_limit' => 'nullable|integer|min:0',
            'note' => 'nullable|string',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pendaftaran member gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $member = DB::transaction(function () use ($request, $tenantId) {
            /** @var MemberType $memberType */
            $memberType = MemberType::findOrFail($request->input('member_type_id'));
            $memberNo = $request->input('member_no');
            $cardCode = $request->input('card_code') ?: ('CARD-' . $memberNo);

            $member = Member::create([
                'tenant_id' => $tenantId,
                'member_no' => $memberNo,
                'member_type_id' => $memberType->id,
                'department_id' => $request->input('department_id'),
                'employee_no' => $request->input('employee_no'),
                'name' => $request->input('name'),
                'phone' => $request->input('phone'),
                'email' => $request->input('email'),
                'card_code' => $cardCode,
                'status' => 'active',
                'credit_limit' => $request->input('credit_limit', $memberType->default_credit_limit),
                'joined_at' => now(),
                'note' => $request->input('note'),
            ]);

            MemberWallet::create([
                'member_id' => $member->id,
                'balance' => 0,
                'credit_used' => 0,
            ]);

            return $member->load(['memberType', 'department', 'wallet']);
        });

        return response()->json([
            'success' => true,
            'message' => 'Member berhasil didaftarkan',
            'data' => $member,
        ], 201);
    }

    /**
     * Scan Kartu / QR atau Nomor Member di Kasir
     */
    public function lookupByCode(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $code = trim((string) $request->query('code', ''));

        if ($code === '') {
            return response()->json([
                'success' => false,
                'message' => 'Parameter code (nomor kartu / QR / nomor member) wajib diisi.',
            ], 422);
        }

        $member = Member::with(['memberType', 'department', 'wallet'])
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->where(function ($q) use ($code) {
                $q->whereRaw('LOWER(card_code) = LOWER(?)', [$code])
                    ->orWhereRaw('LOWER(member_no) = LOWER(?)', [$code])
                    ->orWhere('phone', $code);
            })
            ->first();

        if (!$member) {
            return response()->json([
                'success' => false,
                'message' => 'Member tidak ditemukan atau tidak aktif.',
            ], 404);
        }

        return response()->json([
            'success' => true,
            'data' => $member,
        ]);
    }

    /**
     * Snapshot ringan member aktif untuk cache offline di layar Kasir (POS)
     */
    public function posCache(Request $request): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;

        $members = Member::with([
            'memberType:id,name,discount_percent',
            'wallet:member_id,balance,credit_used',
        ])
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->orderBy('name')
            ->get()
            ->map(fn (Member $m) => [
                'id' => $m->id,
                'member_no' => $m->member_no,
                'card_code' => $m->card_code,
                'name' => $m->name,
                'phone' => $m->phone,
                'discount_percent' => (float) ($m->memberType?->discount_percent ?? 0),
                'wallet_balance' => (int) ($m->wallet?->balance ?? 0),
                'credit_limit' => (int) $m->credit_limit,
                'credit_used' => (int) ($m->wallet?->credit_used ?? 0),
            ])
            ->values();

        return response()->json([
            'success' => true,
            'data' => $members,
        ]);
    }

    // --- DEPARTMENTS: UPDATE & DELETE ---
    public function updateDepartment(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $department = Department::where('tenant_id', $tenantId)->findOrFail($id);

        $validator = Validator::make($request->all(), [
            'code' => [
                'sometimes',
                'required',
                'string',
                'max:30',
                Rule::unique('departments', 'code')
                    ->where('tenant_id', $tenantId)
                    ->ignore($department->id),
            ],
            'name' => 'sometimes|required|string|max:100',
            'is_active' => 'sometimes|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'errors' => $validator->errors()], 422);
        }

        $department->update($validator->validated());

        return response()->json([
            'success' => true,
            'message' => 'Departemen berhasil diperbarui',
            'data' => $department,
        ]);
    }

    public function destroyDepartment(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $department = Department::where('tenant_id', $tenantId)->findOrFail($id);

        $isUsed = Member::withTrashed()
            ->where('tenant_id', $tenantId)
            ->where('department_id', $department->id)
            ->exists();

        if ($isUsed) {
            return response()->json([
                'success' => false,
                'message' => 'Departemen tidak dapat dihapus karena masih digunakan oleh data member. Silakan nonaktifkan saja.',
            ], 422);
        }

        $department->delete();

        return response()->json([
            'success' => true,
            'message' => 'Departemen berhasil dihapus',
        ]);
    }

    // --- MEMBER TYPES: UPDATE & DELETE ---
    public function updateMemberType(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $type = MemberType::where('tenant_id', $tenantId)->findOrFail($id);

        $validator = Validator::make($request->all(), [
            'name' => 'sometimes|required|string|max:100',
            'discount_percent' => 'sometimes|nullable|numeric|min:0|max:100',
            'default_credit_limit' => 'sometimes|nullable|integer|min:0',
            'points_rate' => 'sometimes|nullable|numeric|min:0',
            'is_active' => 'sometimes|boolean',
        ]);

        if ($validator->fails()) {
            return response()->json(['success' => false, 'errors' => $validator->errors()], 422);
        }

        $data = $validator->validated();
        if (array_key_exists('discount_percent', $data) && $data['discount_percent'] === null) {
            $data['discount_percent'] = 0;
        }
        if (array_key_exists('default_credit_limit', $data) && $data['default_credit_limit'] === null) {
            $data['default_credit_limit'] = 0;
        }
        if (array_key_exists('points_rate', $data) && $data['points_rate'] === null) {
            $data['points_rate'] = 0;
        }

        $type->update($data);

        return response()->json([
            'success' => true,
            'message' => 'Tipe member berhasil diperbarui',
            'data' => $type,
        ]);
    }

    public function destroyMemberType(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $type = MemberType::where('tenant_id', $tenantId)->findOrFail($id);

        $isUsed = Member::withTrashed()
            ->where('tenant_id', $tenantId)
            ->where('member_type_id', $type->id)
            ->exists();

        if ($isUsed) {
            return response()->json([
                'success' => false,
                'message' => 'Tipe member tidak dapat dihapus karena masih digunakan oleh data member. Silakan nonaktifkan saja.',
            ], 422);
        }

        $type->delete();

        return response()->json([
            'success' => true,
            'message' => 'Tipe member berhasil dihapus',
        ]);
    }

    // --- MEMBERS: UPDATE & SOFT DELETE ---
    public function update(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $member = Member::where('tenant_id', $tenantId)->findOrFail($id);

        $validator = Validator::make($request->all(), [
            'member_no' => [
                'sometimes',
                'required',
                'string',
                'max:50',
                Rule::unique('members', 'member_no')
                    ->where('tenant_id', $tenantId)
                    ->ignore($member->id),
            ],
            'member_type_id' => [
                'sometimes',
                'required',
                Rule::exists('member_types', 'id')->where('tenant_id', $tenantId),
            ],
            'department_id' => [
                'sometimes',
                'nullable',
                Rule::exists('departments', 'id')->where('tenant_id', $tenantId),
            ],
            'employee_no' => 'sometimes|nullable|string|max:50',
            'name' => 'sometimes|required|string|max:150',
            'phone' => 'sometimes|nullable|string|max:30',
            'email' => 'sometimes|nullable|email|max:100',
            'card_code' => [
                'sometimes',
                'nullable',
                'string',
                'max:100',
                Rule::unique('members', 'card_code')
                    ->where('tenant_id', $tenantId)
                    ->ignore($member->id),
            ],
            'status' => 'sometimes|in:active,inactive',
            'credit_limit' => 'sometimes|nullable|integer|min:0',
            'note' => 'sometimes|nullable|string',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi pembaruan member gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        $data = $validator->validated();

        if (array_key_exists('card_code', $data) && empty($data['card_code'])) {
            $data['card_code'] = 'CARD-' . ($data['member_no'] ?? $member->member_no);
        }

        if (array_key_exists('credit_limit', $data) && $data['credit_limit'] === null) {
            $typeId = $data['member_type_id'] ?? $member->member_type_id;
            $memberType = MemberType::where('tenant_id', $tenantId)->findOrFail($typeId);
            $data['credit_limit'] = $memberType->default_credit_limit;
        }

        $member->update($data);

        return response()->json([
            'success' => true,
            'message' => 'Data member berhasil diperbarui',
            'data' => $member->load(['memberType', 'department', 'wallet']),
        ]);
    }

    public function destroy(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $member = Member::with('wallet')
            ->where('tenant_id', $tenantId)
            ->findOrFail($id);

        if ($member->wallet && ($member->wallet->balance > 0 || $member->wallet->credit_used > 0)) {
            return response()->json([
                'success' => false,
                'message' => 'Member masih memiliki saldo deposit atau kredit terpakai. Lunasi atau nonaktifkan statusnya terlebih dahulu.',
            ], 422);
        }

        $member->update(['status' => 'inactive']);
        $member->delete(); // Soft delete

        return response()->json([
            'success' => true,
            'message' => 'Member berhasil dihapus',
        ]);
    }

    // --- MEMBER WALLET (SALDO PRABAYAR) ---
    public function topup(Request $request, int $id, TopUpMemberWalletService $topUpService): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'outlet_id' => 'nullable|integer|exists:outlets,id',
            'payment_method_id' => 'required|integer|exists:payment_methods,id',
            'amount' => 'required|integer|min:1000',
            'reference' => 'nullable|string|max:100',
            'note' => 'nullable|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi top-up saldo gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $tx = $topUpService->execute($id, $validator->validated(), $user->id, $user->tenant_id);

            $member = Member::with(['memberType', 'department', 'wallet'])
                ->where('tenant_id', $user->tenant_id)
                ->find($id);

            return response()->json([
                'success' => true,
                'message' => 'Top-up saldo member berhasil',
                'data' => [
                    'transaction' => $tx,
                    'member' => $member,
                ],
            ], 201);
        } catch (\Symfony\Component\HttpKernel\Exception\HttpExceptionInterface $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], $e->getStatusCode());
        }
    }

    public function walletTransactions(Request $request, int $id): JsonResponse
    {
        $tenantId = $request->user()->tenant_id;
        $member = Member::with('wallet')
            ->where('tenant_id', $tenantId)
            ->findOrFail($id);

        $transactions = WalletTransaction::with(['paymentMethod:id,name,type', 'creator:id,name', 'sale:id,receipt_no'])
            ->where('tenant_id', $tenantId)
            ->where('member_id', $member->id)
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        return response()->json([
            'success' => true,
            'data' => [
                'balance' => (int) ($member->wallet?->balance ?? 0),
                'transactions' => $transactions,
            ],
        ]);
    }
}