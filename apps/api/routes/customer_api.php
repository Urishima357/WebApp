<?php

use App\Modules\Customer\PilotBookings;
use App\Modules\Customer\PilotCustomerAccounts;
use App\Modules\Customer\PilotCustomerAuth;
use App\Modules\Customer\PilotCustomerVehicles;
use App\Modules\Customer\PilotContactSettings;
use App\Modules\Customer\PilotCustomerWorkOrders;
use App\Modules\Customer\PilotShowroomCatalog;
use Illuminate\Support\Facades\Route;

Route::post('register', [PilotCustomerAccounts::class, 'register']);
Route::post('login', [PilotCustomerAccounts::class, 'login']);
Route::get('contact', [PilotContactSettings::class, 'contact']);
Route::get('showroom', [PilotShowroomCatalog::class, 'index']);
Route::get('showroom/{unit}', [PilotShowroomCatalog::class, 'show'])->whereNumber('unit');
Route::get('showroom/{unit}/photo/{side?}', [PilotShowroomCatalog::class, 'photo'])
    ->whereNumber('unit')
    ->whereIn('side', ['front', 'right', 'left']);

Route::middleware(PilotCustomerAuth::class)->group(function () {
    Route::delete('logout', [PilotCustomerAccounts::class, 'logout']);
    Route::get('slots', [PilotBookings::class, 'slots']);
    Route::get('bookings', [PilotBookings::class, 'index']);
    Route::post('bookings', [PilotBookings::class, 'store']);
    Route::get('bookings/{booking}', [PilotBookings::class, 'show'])->whereNumber('booking');
    Route::post('bookings/{booking}/cancel', [PilotBookings::class, 'cancel'])->whereNumber('booking');
    Route::get('vehicles', [PilotCustomerVehicles::class, 'index']);
    Route::post('vehicles', [PilotCustomerVehicles::class, 'store']);
    Route::get('vehicles/{vehicle}', [PilotCustomerVehicles::class, 'show'])->whereNumber('vehicle');
    Route::patch('vehicles/{vehicle}', [PilotCustomerVehicles::class, 'update'])->whereNumber('vehicle');
    Route::delete('vehicles/{vehicle}', [PilotCustomerVehicles::class, 'destroy'])->whereNumber('vehicle');
    Route::get('work-orders', [PilotCustomerWorkOrders::class, 'index']);
    Route::get('work-orders/{work}', [PilotCustomerWorkOrders::class, 'show'])->whereNumber('work');
    Route::post('work-orders/{work}/approval', [PilotCustomerWorkOrders::class, 'approval'])->whereNumber('work');
});
