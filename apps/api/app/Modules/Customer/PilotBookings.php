<?php

namespace App\Modules\Customer;

use App\Modules\Workshop\PilotCatalog;
use App\Support\PilotNumbers;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PilotBookings
{
    public function index(Request $request): JsonResponse
    {
        $rows = DB::table('bookings')
            ->where('customer_account_id', $request->user()->id)
            ->orderByDesc('slot_date')
            ->orderByDesc('slot_time')
            ->orderByDesc('id')
            ->limit(100)
            ->get();

        return response()->json([
            'data' => $rows->map(fn ($row) => $this->present($row))->all(),
        ]);
    }

    public function staffIndex(Request $request): JsonResponse
    {
        abort_unless($request->user()->canWork(), 403);
        $data = $request->validate(['date' => ['nullable', 'date_format:Y-m-d']]);
        $query = DB::table('bookings')
            ->leftJoin('customer_accounts', 'customer_accounts.id', '=', 'bookings.customer_account_id')
            ->orderBy('bookings.slot_date')
            ->orderBy('bookings.slot_time')
            ->orderBy('bookings.id')
            ->limit(50);
        if (($data['date'] ?? null) !== null) {
            $query->where('bookings.slot_date', $data['date']);
        } else {
            // Default panel "Booking masuk": hanya reservasi aktif yang jadwalnya belum lewat.
            $now = now();
            $query->where('bookings.status', 'booked')
                ->where(function ($upcoming) use ($now) {
                    $upcoming->where('bookings.slot_date', '>', $now->toDateString())
                        ->orWhere(function ($today) use ($now) {
                            $today->where('bookings.slot_date', $now->toDateString())
                                ->where('bookings.slot_time', '>', $now->format('H:i:s'));
                        });
                });
        }
        $rows = $query->get([
            'bookings.*',
            'customer_accounts.name as customer_name',
            'customer_accounts.phone as customer_phone',
        ]);

        return response()->json([
            'data' => $rows->map(fn ($row) => [
                ...$this->present($row),
                'customer_name' => $row->customer_name,
                'customer_phone' => $row->customer_phone,
            ])->all(),
        ]);
    }

    public function show(Request $request, int $booking): JsonResponse
    {
        $row = DB::table('bookings')
            ->where('id', $booking)
            ->where('customer_account_id', $request->user()->id)
            ->first();
        abort_if(!$row, 404, 'Reservasi tidak ditemukan.');

        return response()->json(['booking' => $this->present($row)]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'],
            'time' => ['required', 'date_format:H:i'],
            'vehicle_id' => ['nullable', 'integer', 'min:1'],
            'plate' => ['required_without:vehicle_id', 'nullable', 'string', 'max:20'],
            'vehicle_model' => ['required_without:vehicle_id', 'nullable', 'string', 'max:120'],
            'vehicle_year' => ['nullable', 'integer', 'min:1900', 'max:2100'],
            'complaint' => ['required', 'string', 'max:1000'],
        ], [
            'date.required' => 'Tanggal wajib dipilih.',
            'date.date_format' => 'Format tanggal harus YYYY-MM-DD.',
            'time.required' => 'Jam wajib dipilih.',
            'time.date_format' => 'Format jam harus HH:MM.',
            'vehicle_id.integer' => 'Motor tidak valid.',
            'plate.required_without' => 'Pilih motor dari Garasi Saya.',
            'vehicle_model.required_without' => 'Pilih motor dari Garasi Saya.',
            'complaint.required' => 'Keluhan wajib diisi.',
        ]);

        $date = $data['date'];
        $time = $data['time'];
        if ($date < now()->toDateString()) {
            throw ValidationException::withMessages(['date' => 'Tanggal sudah lewat.']);
        }
        $complaint = trim($data['complaint']);
        if ($complaint === '') {
            throw ValidationException::withMessages(['complaint' => 'Keluhan wajib diisi.']);
        }
        $requestedVehicleId = isset($data['vehicle_id']) ? (int) $data['vehicle_id'] : null;
        $legacyPlate = isset($data['plate']) ? mb_strtoupper(trim((string) $data['plate']), 'UTF-8') : '';

        $accountId = (int) $request->user()->id;
        try {
            $id = DB::transaction(function () use ($date, $time, $complaint, $requestedVehicleId, $legacyPlate, $accountId) {
                $linkedCustomerId = PilotCustomerLink::ensureCustomerId($accountId);
                if ($requestedVehicleId !== null) {
                    $vehicle = DB::table('vehicles')
                        ->where('id', $requestedVehicleId)
                        ->where('customer_id', $linkedCustomerId)
                        ->first();
                    if (!$vehicle) {
                        throw ValidationException::withMessages(['vehicle_id' => 'Motor tidak ditemukan di Garasi Saya.']);
                    }
                } else {
                    // Kompatibilitas app lama: cocokkan plat ke motor milik akun.
                    $plateKey = $legacyPlate === '' ? null : PilotCatalog::plateKey($legacyPlate);
                    $vehicle = $plateKey === null ? null : DB::table('vehicles')
                        ->where('customer_id', $linkedCustomerId)
                        ->where('plate_key', $plateKey)
                        ->first();
                    if (!$vehicle) {
                        throw ValidationException::withMessages(['vehicle_id' => 'Pilih motor dari Garasi Saya untuk reservasi ini.']);
                    }
                }

                $settings = DB::table('booking_settings')->where('id', 1)->lockForUpdate()->first();
                $open = $this->minutes(substr((string) $settings->open_time, 0, 5));
                $close = $this->minutes(substr((string) $settings->close_time, 0, 5));
                $step = (int) $settings->slot_minutes;
                $quota = (int) $settings->quota_per_slot;

                $minutes = $this->minutes($time);
                if ($minutes < $open || $minutes + $step > $close || ($minutes - $open) % $step !== 0) {
                    throw ValidationException::withMessages(['time' => 'Jam yang dipilih tidak tersedia.']);
                }

                $now = now();
                $slotStart = Carbon::createFromFormat('Y-m-d H:i', $date.' '.$time);
                if ($slotStart->lessThanOrEqualTo($now)) {
                    throw ValidationException::withMessages(['time' => 'Slot ini sudah lewat. Pilih jam lain.']);
                }

                $slotTime = $time.':00';
                $duplicate = DB::table('bookings')
                    ->where('customer_account_id', $accountId)
                    ->where('slot_date', $date)
                    ->where('slot_time', $slotTime)
                    ->whereIn('status', ['booked', 'arrived'])
                    ->exists();
                if ($duplicate) {
                    throw ValidationException::withMessages(['time' => 'Kamu sudah punya reservasi di slot ini.']);
                }

                $used = DB::table('bookings')
                    ->where('slot_date', $date)
                    ->where('slot_time', $slotTime)
                    ->whereIn('status', ['booked', 'arrived'])
                    ->count();
                if ($used >= $quota) {
                    throw ValidationException::withMessages(['time' => 'Slot ini sudah penuh. Pilih jam lain.']);
                }

                $number = PilotNumbers::next('BKG', $now);
                $queueNumber = ((int) DB::table('bookings')->where('slot_date', $date)->max('queue_number')) + 1;
                return DB::table('bookings')->insertGetId([
                    'booking_number' => $number,
                    'queue_number' => $queueNumber,
                    'customer_account_id' => $accountId,
                    'vehicle_id' => $vehicle->id,
                    'slot_date' => $date,
                    'slot_time' => $slotTime,
                    'status' => 'booked',
                    'plate' => $vehicle->plate,
                    'vehicle_model' => $vehicle->model,
                    'vehicle_year' => $vehicle->year === null ? null : (int) $vehicle->year,
                    'complaint' => $complaint,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }, 3);
        } catch (UniqueConstraintViolationException $error) {
            return response()->json(['message' => 'Nomor booking bentrok. Silakan coba lagi.'], 409);
        }

        $row = DB::table('bookings')->where('id', $id)->first();

        return response()->json(['booking' => $this->present($row)], 201);
    }

    public function cancel(Request $request, int $booking): JsonResponse
    {
        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:500'],
        ]);
        $customerId = (int) $request->user()->id;
        $result = DB::transaction(function () use ($booking, $customerId, $data) {
            $row = DB::table('bookings')
                ->where('id', $booking)
                ->where('customer_account_id', $customerId)
                ->lockForUpdate()
                ->first();
            if (!$row) {
                abort(404, 'Reservasi tidak ditemukan.');
            }
            if ($row->status === 'cancelled') {
                throw ValidationException::withMessages(['booking' => 'Reservasi ini sudah dibatalkan.']);
            }
            if ($row->status !== 'booked') {
                throw ValidationException::withMessages(['booking' => 'Reservasi sudah ditangani bengkel dan tidak dapat dibatalkan.']);
            }
            $slotStart = Carbon::createFromFormat('Y-m-d H:i', substr((string) $row->slot_date, 0, 10).' '.substr((string) $row->slot_time, 0, 5));
            if ($slotStart->lessThanOrEqualTo(now())) {
                throw ValidationException::withMessages(['booking' => 'Reservasi tidak dapat dibatalkan karena jadwal sudah lewat.']);
            }
            $now = now();
            $reason = isset($data['reason']) && trim($data['reason']) !== '' ? trim($data['reason']) : null;
            DB::table('bookings')->where('id', $row->id)->update([
                'status' => 'cancelled',
                'cancel_reason' => $reason,
                'cancelled_at' => $now,
                'updated_at' => $now,
            ]);

            return ['id' => $row->id, 'status' => 'cancelled'];
        }, 3);

        $row = DB::table('bookings')->where('id', $result['id'])->first();

        return response()->json(['booking' => $this->present($row)]);
    }

    public function slots(Request $request): JsonResponse
    {
        $data = $request->validate([
            'date' => ['required', 'date_format:Y-m-d'],
        ], [
            'date.required' => 'Tanggal wajib dipilih.',
            'date.date_format' => 'Format tanggal harus YYYY-MM-DD.',
        ]);

        $date = $data['date'];
        $today = now()->toDateString();
        if ($date < $today) {
            throw ValidationException::withMessages(['date' => 'Tanggal sudah lewat.']);
        }

        $settings = app(PilotBookingSettings::class)->payload();
        $open = $this->minutes($settings['open_time']);
        $close = $this->minutes($settings['close_time']);
        $step = $settings['slot_minutes'];

        $used = DB::table('bookings')
            ->where('slot_date', $date)
            ->whereIn('status', ['booked', 'arrived'])
            ->selectRaw('slot_time, COUNT(*) as used')
            ->groupBy('slot_time')
            ->pluck('used', 'slot_time')
            ->all();

        $now = now();
        $slots = [];
        for ($start = $open; $start + $step <= $close; $start += $step) {
            $time = sprintf('%02d:%02d', intdiv($start, 60), $start % 60);
            $booked = 0;
            foreach ($used as $slotTime => $count) {
                if (substr((string) $slotTime, 0, 5) === $time) {
                    $booked = (int) $count;
                    break;
                }
            }
            $remaining = max(0, $settings['quota_per_slot'] - $booked);
            $slotStart = Carbon::createFromFormat('Y-m-d H:i', $date.' '.$time);
            $isPast = $slotStart->lessThanOrEqualTo($now);
            $slots[] = [
                'time' => $time,
                'remaining' => $remaining,
                'available' => !$isPast && $remaining > 0,
            ];
        }

        return response()->json([
            'date' => $date,
            'settings' => $settings,
            'slots' => $slots,
        ]);
    }

    private function minutes(string $time): int
    {
        [$hour, $minute] = array_map('intval', explode(':', $time));

        return $hour * 60 + $minute;
    }

    private function present(object $row): array
    {
        $date = substr((string) $row->slot_date, 0, 10);
        $time = substr((string) $row->slot_time, 0, 5);
        $slotStart = Carbon::createFromFormat('Y-m-d H:i', $date.' '.$time);

        $queueNumber = $row->queue_number === null ? null : (int) $row->queue_number;
        $status = $row->status;
        if ($status === 'booked' && $slotStart->lessThanOrEqualTo(now())) {
            $status = 'expired';
        }

        return [
            'id' => (int) $row->id,
            'booking_number' => $row->booking_number,
            'queue_number' => $queueNumber,
            'queue_code' => $queueNumber === null ? null : sprintf('A-%03d', $queueNumber),
            'status' => $status,
            'vehicle_id' => ($row->vehicle_id ?? null) === null ? null : (int) $row->vehicle_id,
            'slot_date' => $date,
            'slot_time' => $time,
            'plate' => $row->plate,
            'vehicle_model' => $row->vehicle_model,
            'vehicle_year' => $row->vehicle_year === null ? null : (int) $row->vehicle_year,
            'complaint' => $row->complaint,
            'cancel_reason' => $row->cancel_reason,
            'cancelled_at' => $row->cancelled_at === null ? null : Carbon::parse($row->cancelled_at)->toIso8601String(),
            'arrived_at' => ($row->arrived_at ?? null) === null ? null : Carbon::parse($row->arrived_at)->toIso8601String(),
            'can_cancel' => $row->status === 'booked' && $slotStart->greaterThan(now()),
            'created_at' => $row->created_at === null ? null : Carbon::parse($row->created_at)->toIso8601String(),
        ];
    }
}
