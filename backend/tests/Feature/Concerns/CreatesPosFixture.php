<?php

namespace Tests\Feature\Concerns;

use App\Models\User;
use App\Modules\Cash\Models\Register;
use App\Modules\Catalog\Models\Category;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\ProductVariant;
use App\Modules\Catalog\Models\Unit;
use App\Modules\Core\Database\Seeders\CoreSeeder;
use App\Modules\Core\Models\Outlet;
use App\Modules\Core\Models\PaymentMethod;
use App\Modules\Core\Models\Tenant;
use App\Modules\Member\Models\Member;
use App\Modules\Member\Models\MemberType;
use App\Modules\Member\Models\MemberWallet;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Laravel\Sanctum\Sanctum;
use Spatie\Permission\PermissionRegistrar;

trait CreatesPosFixture
{
    protected Tenant $tenant;
    protected Outlet $outlet;
    protected Register $register;
    protected User $admin;
    protected User $manager;
    protected User $supervisor;
    protected User $kasir;
    protected PaymentMethod $cashMethod;
    protected PaymentMethod $qrisMethod;
    protected Unit $pcsUnit;
    protected Product $product;
    protected ProductVariant $variant;
    protected Member $member;

    protected function setUpPosFixture(float $initialStock = 50): void
    {
        app()[PermissionRegistrar::class]->forgetCachedPermissions();

        $this->seed(CoreSeeder::class);

        $this->tenant = Tenant::where('code', 'neraca-demo')->firstOrFail();
        $this->outlet = Outlet::where('tenant_id', $this->tenant->id)->firstOrFail();

        $this->cashMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'CASH')
            ->firstOrFail();
        $this->qrisMethod = PaymentMethod::where('tenant_id', $this->tenant->id)
            ->where('code', 'QRIS')
            ->firstOrFail();

        $this->register = Register::create([
            'tenant_id' => $this->tenant->id,
            'outlet_id' => $this->outlet->id,
            'name' => 'Kasir Utama Test',
            'code' => 'REG-TEST-01',
            'is_active' => true,
        ]);

        $this->admin = $this->createUserWithRole('admin@test.local', 'Admin Test', 'admin', '111111');
        $this->manager = $this->createUserWithRole('manager@test.local', 'Manager Test', 'manager', '222222');
        $this->supervisor = $this->createUserWithRole('spv@test.local', 'Supervisor Test', 'supervisor', '333333');
        $this->kasir = $this->createUserWithRole('kasir@test.local', 'Kasir Test', 'kasir', '123456');

        // Login sebagai admin sementara agar trait BelongsToTenant mengisi tenant_id katalog
        Sanctum::actingAs($this->admin);

        $category = Category::create([
            'name' => 'Minuman Test',
            'sort_order' => 1,
            'is_active' => true,
        ]);

        $this->pcsUnit = Unit::create([
            'code' => 'pcs',
            'name' => 'Pieces',
        ]);

        $this->product = Product::create([
            'category_id' => $category->id,
            'name' => 'Kopi Susu Test',
            'kind' => 'goods',
            'track_stock' => true,
            'is_active' => true,
        ]);

        $this->variant = ProductVariant::create([
            'product_id' => $this->product->id,
            'sku' => 'KOPI-TEST-01',
            'name' => 'Regular',
            'base_unit_id' => $this->pcsUnit->id,
            'cost_price' => 10000,
            'sell_price' => 25000,
            'is_active' => true,
        ]);

        DB::table('stock_levels')->insert([
            'outlet_id' => $this->outlet->id,
            'variant_id' => $this->variant->id,
            'qty' => $initialStock,
            'reorder_point' => 10,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $memberType = MemberType::create([
            'tenant_id' => $this->tenant->id,
            'name' => 'Karyawan 10%',
            'discount_percent' => 10,
            'default_credit_limit' => 500000,
            'points_rate' => 0,
            'is_active' => true,
        ]);

        $this->member = Member::create([
            'tenant_id' => $this->tenant->id,
            'member_no' => 'MBR-TEST-01',
            'member_type_id' => $memberType->id,
            'name' => 'Budi Member',
            'card_code' => 'CARD-MBR-TEST-01',
            'status' => 'active',
            'credit_limit' => 500000,
            'joined_at' => now(),
        ]);

        MemberWallet::create([
            'member_id' => $this->member->id,
            'balance' => 0,
            'credit_used' => 0,
        ]);
    }

    protected function createUserWithRole(string $email, string $name, string $role, string $pin): User
    {
        $user = User::create([
            'tenant_id' => $this->tenant->id,
            'name' => $name,
            'email' => $email,
            'password' => Hash::make('password'),
            'pin_hash' => Hash::make($pin),
            'is_active' => true,
        ]);

        $user->assignRole($role);
        $user->outlets()->syncWithoutDetaching([$this->outlet->id => ['is_default' => true]]);

        return $user;
    }

    protected function openShiftFor(User $user, int $openingCash = 200000): int
    {
        Sanctum::actingAs($user);

        $response = $this->postJson('/api/v1/shifts/open', [
            'outlet_id' => $this->outlet->id,
            'register_id' => $this->register->id,
            'opening_cash' => $openingCash,
            'note' => 'Buka shift otomatis test',
        ]);

        $response->assertCreated();

        return (int) $response->json('data.id');
    }

    protected function buildSaleItemPayload(float $qty = 2, ?int $unitPrice = null): array
    {
        return [
            'variant_id' => $this->variant->id,
            'unit_id' => $this->pcsUnit->id,
            'name_snapshot' => $this->product->name . ' - ' . $this->variant->name,
            'sku_snapshot' => $this->variant->sku,
            'qty' => $qty,
            'unit_price' => $unitPrice ?? (int) $this->variant->sell_price,
            'cost_snapshot' => (int) $this->variant->cost_price,
        ];
    }
}