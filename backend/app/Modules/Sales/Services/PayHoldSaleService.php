<?php

namespace App\Modules\Sales\Services;

use App\Modules\Cash\Models\Shift;
use App\Modules\Sales\Models\Sale;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

class PayHoldSaleService
{
    protected CreateSaleService $createSaleService;

    public function __construct(CreateSaleService $createSaleService)
    {
        $this->createSaleService = $createSaleService;
    }

    public function execute(int $saleId, array $data, int $cashierId): Sale
    {
        return DB::transaction(function () use ($saleId, $data, $cashierId) {
            /** @var Sale|null $sale */
            $sale = Sale::with(['items'])
                ->where('id', $saleId)
                ->lockForUpdate()
                ->first();

            if (!$sale) {
                throw new HttpException(404, 'Transaksi tidak ditemukan.');
            }

            if ($sale->status !== 'hold') {
                throw new HttpException(422, "Transaksi ini tidak dalam status 'hold'. Status saat ini: {$sale->status}");
            }

            //Cari Shift Aktif Kasir
            /** @var Shift|null $shift */
            $shift = Shift::where('outlet_id', $sale->outlet_id)
                ->where('user_id', $cashierId)
                ->where('status', 'open')
                ->lockForUpdate()
                ->first();

            if (!$shift) {
                throw new HttpException(422, 'Tidak ada shift kasir yang aktif untuk memproses pembayaran.');
            }

            // Validasi & Hitung Pembayaran (Tunggal maupun Split Payment)
            $paymentSummary = $this->createSaleService->validateAndSummarizePayments(
                $data['payments'] ?? [],
                (int) $sale->grand_total,
                $sale->member_id ? (int) $sale->member_id : null
            );
            $paidTotal = $paymentSummary['paid_total'];
            $changeTotal = $paymentSummary['change_total'];

            //Update Status Transaksi menjadi Completed
            $sale->update([
                'status' => 'completed',
                'shift_id' => $shift->id,
                'paid_total' => $paidTotal,
                'change_total' => $changeTotal,
                'sold_at' => now(),
            ]);

            //Potong Stok Barang
            $itemsPayload = $sale->items->map(function ($item) {
                return [
                    'variant_id' => $item->variant_id,
                    'unit_id' => $item->unit_id,
                    'qty' => (float) $item->qty,
                    'cost_snapshot' => $item->cost_snapshot,
                    'modifiers' => $item->modifiers,
                ];
            })->toArray();

            $this->createSaleService->deductStock($itemsPayload, $sale->outlet_id, $sale, $cashierId);

            //Simpan Payments & Mutasi Kas Laci
            $this->createSaleService->processPayments($data['payments'], $sale, $shift, $cashierId, $changeTotal);

            return $sale->load(['items', 'payments.paymentMethod', 'cashier', 'member.memberType', 'member.wallet']);
        });
    }
}