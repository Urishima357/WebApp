<?php

use App\Modules\Audit\PilotAudit;
use App\Modules\Customer\PilotBookings;
use App\Modules\Customer\PilotBookingSettings;
use App\Modules\Customer\PilotContactSettings;
use App\Modules\Finance\PilotExpenses;
use App\Modules\Identity\CheckPilotSession;
use App\Support\PilotReadiness;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\View\Middleware\ShareErrorsFromSession;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use App\Modules\Identity\PilotSession;
use App\Modules\Identity\PilotStaffAccounts;
use App\Modules\Purchasing\PilotReceipts;
use App\Modules\Showroom\PilotShowroom;
use App\Modules\Workshop\PilotCatalog;
use App\Modules\Workshop\PilotSummary;
use App\Modules\Workshop\PilotWorkOrders;
use Illuminate\Support\Facades\Route;

Route::get('ready', PilotReadiness::class)
    ->withoutMiddleware([StartSession::class, ShareErrorsFromSession::class, PreventRequestForgery::class]);

Route::prefix('pilot/api')->middleware([CheckPilotSession::class, 'cache.headers:private;no_store'])->group(function () {
    Route::get('session', [PilotSession::class, 'show']);
    Route::post('session', [PilotSession::class, 'login']);
    Route::delete('session', [PilotSession::class, 'logout'])->middleware('auth');

    Route::middleware('auth')->group(function () {
        Route::get('staff-accounts', [PilotStaffAccounts::class, 'index']);
        Route::post('staff-accounts', [PilotStaffAccounts::class, 'store']);
        Route::patch('staff-accounts/{staff}', [PilotStaffAccounts::class, 'update'])->whereNumber('staff');
        Route::delete('staff-accounts/{staff}', [PilotStaffAccounts::class, 'destroy'])->whereNumber('staff');
        Route::post('staff-accounts/{staff}/restore', [PilotStaffAccounts::class, 'restore'])->whereNumber('staff');
        Route::get('bookings', [PilotBookings::class, 'staffIndex']);
        Route::post('bookings/{booking}/work-order', [PilotWorkOrders::class, 'storeFromBooking'])->whereNumber('booking');
        Route::get('booking-settings', [PilotBookingSettings::class, 'show']);
        Route::patch('booking-settings', [PilotBookingSettings::class, 'update']);
        Route::get('contact-settings', [PilotContactSettings::class, 'show']);
        Route::patch('contact-settings', [PilotContactSettings::class, 'update']);
        Route::get('summary', PilotSummary::class);
        Route::get('expenses', [PilotExpenses::class, 'index']);
        Route::post('expenses', [PilotExpenses::class, 'store']);
        Route::post('expenses/{expense}/void', [PilotExpenses::class, 'void'])->whereNumber('expense');
        Route::get('audit', [PilotAudit::class, 'index']);
        Route::get('showroom', [PilotShowroom::class, 'index']);
        Route::post('showroom', [PilotShowroom::class, 'save']);
        Route::get('showroom/{unit}', [PilotShowroom::class, 'show'])->whereNumber('unit');
        Route::post('showroom/{unit}', [PilotShowroom::class, 'save'])->whereNumber('unit');
        Route::post('showroom/{unit}/status', [PilotShowroom::class, 'status'])->whereNumber('unit');
        Route::get('showroom/{unit}/photo/{side?}', [PilotShowroom::class, 'photo'])->whereNumber('unit')->whereIn('side', ['front', 'right', 'left']);
        Route::get('catalog', [PilotCatalog::class, 'index']);
        Route::post('customers', [PilotCatalog::class, 'customer']);
        Route::post('vehicles', [PilotCatalog::class, 'vehicle']);
        Route::post('suppliers', [PilotCatalog::class, 'supplier']);
        Route::post('items', [PilotCatalog::class, 'item']);
        Route::get('receipts', [PilotReceipts::class, 'index']);
        Route::post('receipts', [PilotReceipts::class, 'store']);
        Route::get('receipts/{receipt}', [PilotReceipts::class, 'show'])->whereNumber('receipt');
        Route::patch('receipts/{receipt}', [PilotReceipts::class, 'update'])->whereNumber('receipt');
        Route::post('receipts/{receipt}/cancel', [PilotReceipts::class, 'cancel'])->whereNumber('receipt');
        Route::post('receipts/{receipt}/finalize', [PilotReceipts::class, 'finalize'])->whereNumber('receipt');
        Route::get('work-orders', [PilotWorkOrders::class, 'index']);
        Route::post('work-orders', [PilotWorkOrders::class, 'store']);
        Route::prefix('work-orders/{work}')->where(['work' => '[0-9]+'])->group(function () {
            Route::get('', [PilotWorkOrders::class, 'show']);
            Route::post('estimate', [PilotWorkOrders::class, 'estimate']);
            Route::post('approval', [PilotWorkOrders::class, 'approve']);
            Route::post('photos', [PilotWorkOrders::class, 'upload']);
            Route::get('photos/{photo}', [PilotWorkOrders::class, 'photo'])->whereNumber('photo');
            Route::post('issue', [PilotWorkOrders::class, 'issue']);
            Route::post('return', [PilotWorkOrders::class, 'returnPart']);
            Route::post('reopen', [PilotWorkOrders::class, 'reopen']);
            Route::post('finish', [PilotWorkOrders::class, 'finish']);
            Route::post('pay', [PilotWorkOrders::class, 'pay']);
            Route::post('handover', [PilotWorkOrders::class, 'handover']);
            Route::post('cancel', [PilotWorkOrders::class, 'cancel']);
        });
    });
});
