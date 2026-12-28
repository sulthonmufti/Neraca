<?php

namespace App\Modules\Cafe\Services;

use App\Modules\Cafe\Models\ModifierGroup;
use App\Modules\Core\Models\OutletModule;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

class ModifierValidationService
{
    public function isCafeEnabled(int $outletId): bool
    {
        return OutletModule::where('outlet_id', $outletId)
            ->where('module_key', 'cafe')
            ->where('is_enabled', true)
            ->exists();
    }

    /**
     * Ambil seluruh grup modifier aktif beserta opsi aktif yang terpasang pada daftar product_id.
     *
     * @param  array<int>  $productIds
     * @return Collection<int, array<int, array<string, mixed>>>
     */
    public function getGroupsByProductIds(int $tenantId, array $productIds): Collection
    {
        if (empty($productIds)) {
            return collect();
        }

        $pivots = DB::table('product_modifier_groups')
            ->whereIn('product_id', $productIds)
            ->orderBy('sort_order')
            ->orderBy('id')
            ->get(['product_id', 'modifier_group_id', 'sort_order']);

        if ($pivots->isEmpty()) {
            return collect();
        }

        $groupIds = $pivots->pluck('modifier_group_id')->unique()->values()->all();

        $groups = ModifierGroup::where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->whereIn('id', $groupIds)
            ->with([
                'options' => fn ($q) => $q->where('is_active', true)->orderBy('sort_order')->orderBy('id'),
            ])
            ->get()
            ->keyBy('id');

        $grouped = [];
        foreach ($pivots as $pivot) {
            $group = $groups->get($pivot->modifier_group_id);
            if (!$group || $group->options->isEmpty()) {
                continue;
            }

            $minSelect = $group->is_required ? max(1, (int) $group->min_select) : (int) $group->min_select;
            $maxSelect = $group->selection_type === 'single'
                ? 1
                : max($minSelect, (int) $group->max_select);

            $grouped[(int) $pivot->product_id][] = [
                'id' => (int) $group->id,
                'name' => $group->name,
                'selection_type' => $group->selection_type,
                'is_required' => (bool) $group->is_required,
                'min_select' => $minSelect,
                'max_select' => $maxSelect,
                'sort_order' => (int) ($pivot->sort_order ?? $group->sort_order),
                'options' => $group->options->map(fn ($opt) => [
                    'id' => (int) $opt->id,
                    'name' => $opt->name,
                    'price_delta' => (int) $opt->price_delta,
                    'is_default' => (bool) $opt->is_default,
                ])->values()->all(),
            ];
        }

        return collect($grouped);
    }

    /**
     * Validasi & bentuk snapshot modifier dari database untuk satu item penjualan.
     *
     * @return array{modifiers: array<int, array<string, mixed>>, modifier_total: int, has_resolved_modifiers: bool}
     */
    public function resolveAndValidateForItem(
        int $tenantId,
        int $productId,
        array $item,
        bool $cafeEnabled
    ): array {
        $hasExplicitOptionIds = array_key_exists('modifier_option_ids', $item) && is_array($item['modifier_option_ids']);
        $rawModifiers = isset($item['modifiers']) && is_array($item['modifiers']) ? $item['modifiers'] : [];

        $requestedIds = [];
        if ($hasExplicitOptionIds) {
            $requestedIds = $item['modifier_option_ids'];
        } elseif (!empty($rawModifiers)) {
            foreach ($rawModifiers as $m) {
                if (is_array($m) && isset($m['option_id'])) {
                    $requestedIds[] = $m['option_id'];
                }
            }
        }

        $requestedIds = array_values(array_unique(array_filter(
            array_map('intval', $requestedIds),
            fn (int $id) => $id > 0
        )));

        $assignedGroups = $this->getGroupsByProductIds($tenantId, [$productId])->get($productId, []);

        // Jika tidak ada pilihan modifier dikirim dan modul kafe mati atau produk tanpa grup modifier -> lewatkan
        if (empty($requestedIds) && (!$cafeEnabled || empty($assignedGroups))) {
            return [
                'modifiers' => [],
                'modifier_total' => 0,
                'has_resolved_modifiers' => false,
            ];
        }

        // Petakan seluruh opsi valid yang terpasang pada produk ini
        $optionMap = [];
        foreach ($assignedGroups as $group) {
            foreach ($group['options'] as $opt) {
                $optionMap[(int) $opt['id']] = [
                    'group' => $group,
                    'option' => $opt,
                ];
            }
        }

        // Pastikan seluruh opsi yang diminta benar-benar aktif & milik produk ini
        $selectedByGroup = [];
        $resolved = [];
        $modifierTotal = 0;

        foreach ($requestedIds as $optId) {
            if (!isset($optionMap[$optId])) {
                throw new HttpException(422, 'Opsi modifier tidak ditemukan, nonaktif, atau tidak terpasang pada produk ini.');
            }
            $entry = $optionMap[$optId];
            $gid = (int) $entry['group']['id'];
            $selectedByGroup[$gid][] = $entry['option'];
        }

        // Validasi aturan min/max/single/required per grup
        foreach ($assignedGroups as $group) {
            $gid = (int) $group['id'];
            $picked = $selectedByGroup[$gid] ?? [];
            $count = count($picked);
            $min = (int) $group['min_select'];
            $max = (int) $group['max_select'];

            if ($group['selection_type'] === 'single' && $count > 1) {
                throw new HttpException(422, "Grup modifier \"{$group['name']}\" hanya boleh memilih 1 opsi.");
            }
            if ($count < $min) {
                throw new HttpException(422, "Grup modifier \"{$group['name']}\" wajib memilih minimal {$min} opsi.");
            }
            if ($count > $max) {
                throw new HttpException(422, "Grup modifier \"{$group['name']}\" maksimal memilih {$max} opsi.");
            }

            foreach ($picked as $opt) {
                $priceDelta = (int) $opt['price_delta'];
                $modifierTotal += $priceDelta;
                $resolved[] = [
                    'group_id' => $gid,
                    'group_name' => $group['name'],
                    'option_id' => (int) $opt['id'],
                    'option_name' => $opt['name'],
                    'price_delta' => $priceDelta,
                ];
            }
        }

        return [
            'modifiers' => $resolved,
            'modifier_total' => $modifierTotal,
            'has_resolved_modifiers' => !empty($resolved),
        ];
    }
}