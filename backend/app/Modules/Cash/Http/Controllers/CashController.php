<?php

namespace App\Modules\Cash\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Modules\Cash\Services\CloseShiftService;
use App\Modules\Cash\Services\OpenShiftService;
use App\Modules\Cash\Services\RecordCashMovementService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Carbon\Carbon;

class CashController extends Controller
{
    protected OpenShiftService $openShiftService;
    protected CloseShiftService $closeShiftService;
    protected RecordCashMovementService $recordCashMovementService;

    public function __construct(
        OpenShiftService $openShiftService,
        CloseShiftService $closeShiftService,
        RecordCashMovementService $recordCashMovementService
    ) {
        $this->openShiftService = $openShiftService;
        $this->closeShiftService = $closeShiftService;
        $this->recordCashMovementService = $recordCashMovementService;
    }

    public function openShift(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'outlet_id' => 'required|exists:outlets,id',
            'register_id' => 'required|exists:registers,id',
            'opening_cash' => 'required|integer|min:0',
            'note' => 'nullable|string',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi buka shift gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $user = $request->user();
            $shift = $this->openShiftService->execute(
                $request->all(),
                $user->id,
                $user->tenant_id
            );

            return response()->json([
                'success' => true,
                'message' => 'Shift berhasil dibuka',
                'data' => $shift,
            ], 201);
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }

    public function storeMovement(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'type' => 'required|in:cash_in,cash_out',
            'amount' => 'required|integer|min:1',
            'category' => 'nullable|string|max:50',
            'reason' => 'required|string|max:255',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi mutasi kas gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $movement = $this->recordCashMovementService->execute(
                $id,
                $request->input('type'),
                $request->input('amount'),
                $request->input('reason'),
                $request->user()->id,
                null,
                $request->input('category')
            );

            return response()->json([
                'success' => true,
                'message' => 'Mutasi kas berhasil dicatat',
                'data' => $movement,
            ], 201);
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }

    public function closeShift(Request $request, int $id): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'counted_cash' => 'required|integer|min:0',
            'close_note' => 'nullable|string',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'success' => false,
                'message' => 'Validasi tutup shift gagal',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $shift = $this->closeShiftService->execute($id, $request->all());

            return response()->json([
                'success' => true,
                'message' => 'Shift berhasil ditutup dan direkonsiliasi',
                'data' => $shift,
            ], 200);
        } catch (\Exception $e) {
            return response()->json([
                'success' => false,
                'message' => $e->getMessage(),
            ], 400);
        }
    }
    public function currentShift(Request $request): JsonResponse
    {
        $outletId = $request->query('outlet_id', 1);

        $shift = \App\Modules\Cash\Models\Shift::with(['cashMovements' => function ($q) {
            $q->orderByDesc('created_at');
        }])
            ->where('outlet_id', $outletId)
            ->where('status', 'open')
            ->latest('opened_at')
            ->first();

        if (!$shift) {
            return response()->json([
                'success' => true,
                'data' => null,
            ]);
        }

        $movementsSum = (int) $shift->cashMovements->sum('amount');
        $expectedCash = (int) $shift->opening_cash + $movementsSum;

        return response()->json([
            'success' => true,
            'data' => [
                'shift' => $shift,
                'expected_cash' => $expectedCash,
                'movements' => $shift->cashMovements,
            ],
        ]);
    }

    public function listShifts(Request $request): JsonResponse
    {
        $outletId = $request->query('outlet_id');
        $startDate = $request->query('start_date');
        $endDate = $request->query('end_date');

        $start = $startDate
            ? Carbon::parse($startDate, 'Asia/Jakarta')->startOfDay()
            : Carbon::now('Asia/Jakarta')->startOfDay();

        $end = $endDate
            ? Carbon::parse($endDate, 'Asia/Jakarta')->endOfDay()
            : Carbon::now('Asia/Jakarta')->endOfDay();

        $shifts = \App\Modules\Cash\Models\Shift::with(['cashMovements'])
            ->when($outletId, fn ($q) => $q->where('outlet_id', $outletId))
            ->whereBetween('opened_at', [$start, $end])
            ->orderByDesc('opened_at')
            ->get();

        $userIds = $shifts->pluck('opened_by')
            ->merge($shifts->pluck('closed_by'))
            ->filter()
            ->unique()
            ->all();
        $users = User::whereIn('id', $userIds)->pluck('name', 'id');

        $data = $shifts->map(function ($shift) use ($users) {
            $movementsSum = (int) $shift->cashMovements->sum('amount');
            $expectedCash = $shift->status === 'closed' && $shift->expected_cash !== null
                ? (int) $shift->expected_cash
                : (int) $shift->opening_cash + $movementsSum;

            return [
                'id' => $shift->id,
                'outlet_id' => $shift->outlet_id,
                'register_id' => $shift->register_id,
                'status' => $shift->status,
                'opened_by_name' => $users[$shift->opened_by] ?? 'Kasir',
                'closed_by_name' => $shift->closed_by ? ($users[$shift->closed_by] ?? '-') : '-',
                'opened_at' => $shift->opened_at,
                'closed_at' => $shift->closed_at,
                'opening_cash' => (int) $shift->opening_cash,
                'expected_cash' => $expectedCash,
                'counted_cash' => $shift->counted_cash !== null ? (int) $shift->counted_cash : null,
                'diff_cash' => $shift->diff_cash !== null ? (int) $shift->diff_cash : null,
                'note' => $shift->note,
                'movements_count' => $shift->cashMovements->count(),
            ];
        });

        return response()->json([
            'success' => true,
            'data' => $data,
        ]);
    }
}