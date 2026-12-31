<?php

namespace App\Modules\Customer;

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
            'plate' => ['required', 'string', 'max:20'],
            'vehicle_model' => ['required', 'string', 'max:120'],
            'vehicle_year' => ['nullable', 'integer', 'min:1900', 'max:2100'],
            'complaint' => ['required', 'string', 'max:1000'],
        ], [
            'date.required' => 'Tanggal wajib dipilih.',
            'date.date_format' => 'Format tanggal harus YYYY-MM-DD.',
            'time.required' => 'Jam wajib dipilih.',
            'time.date_format' => 'Format jam harus HH:MM.',
            'plate.required' => 'Nomor plat wajib diisi.',
            'vehicle_model.required' => 'Merek/tipe motor wajib diisi.',
            'complaint.required' => 'Keluhan wajib diisi.',
        ]);

        $date = $data['date'];
        $time = $data['time'];
        if ($date < now()->toDateString()) {
            throw ValidationException::withMessages(['date' => 'Tanggal sudah lewat.']);
        }
        $plate = strtoupper(trim($data['plate']));
        $model = trim($data['vehicle_model']);
        $complaint = trim($data['complaint']);
        if ($plate === '') {
            throw ValidationException::withMessages(['plate' => 'Nomor plat wajib diisi.']);
        }
        if ($model === '') {
            throw ValidationException::withMessages(['vehicle_model' => 'Merek/tipe motor wajib diisi.']);
        }
        if ($complaint === '') {
            throw ValidationException::withMessages(['complaint' => 'Keluhan wajib diisi.']);
        }

        $customerId = (int) $request->user()->id;
        try {
            $id = DB::transaction(function () use ($date, $time, $plate, $model, $complaint, $data, $customerId) {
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
                    ->where('customer_account_id', $customerId)
                    ->where('slot_date', $date)
                    ->where('slot_time', $slotTime)
                    ->where('status', '!=', 'cancelled')
                    ->exists();
                if ($duplicate) {
                    throw ValidationException::withMessages(['time' => 'Kamu sudah punya reservasi di slot ini.']);
                }

                $used = DB::table('bookings')
                    ->where('slot_date', $date)
                    ->where('slot_time', $slotTime)
                    ->where('status', '!=', 'cancelled')
                    ->count();
                if ($used >= $quota) {
                    throw ValidationException::withMessages(['time' => 'Slot ini sudah penuh. Pilih jam lain.']);
                }

                $number = PilotNumbers::next('BKG', $now);
                $queueNumber = ((int) DB::table('bookings')->where('slot_date', $date)->max('queue_number')) + 1;
                return DB::table('bookings')->insertGetId([
                    'booking_number' => $number,
                    'queue_number' => $queueNumber,
                    'customer_account_id' => $customerId,
                    'slot_date' => $date,
                    'slot_time' => $slotTime,
                    'status' => 'booked',
                    'plate' => $plate,
                    'vehicle_model' => $model,
                    'vehicle_year' => $data['vehicle_year'] ?? null,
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
            ->where('status', '!=', 'cancelled')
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

        return [
            'id' => (int) $row->id,
            'booking_number' => $row->booking_number,
            'queue_number' => $queueNumber,
            'queue_code' => $queueNumber === null ? null : sprintf('A-%03d', $queueNumber),
            'status' => $row->status,
            'slot_date' => $date,
            'slot_time' => $time,
            'plate' => $row->plate,
            'vehicle_model' => $row->vehicle_model,
            'vehicle_year' => $row->vehicle_year === null ? null : (int) $row->vehicle_year,
            'complaint' => $row->complaint,
            'cancel_reason' => $row->cancel_reason,
            'cancelled_at' => $row->cancelled_at === null ? null : Carbon::parse($row->cancelled_at)->toIso8601String(),
            'can_cancel' => $row->status === 'booked' && $slotStart->greaterThan(now()),
            'created_at' => $row->created_at === null ? null : Carbon::parse($row->created_at)->toIso8601String(),
        ];
    }
}
