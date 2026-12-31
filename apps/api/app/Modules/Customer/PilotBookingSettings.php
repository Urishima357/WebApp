<?php

namespace App\Modules\Customer;

use App\Modules\Audit\PilotAudit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PilotBookingSettings
{
    public function show(Request $request): JsonResponse
    {
        abort_unless($request->user()?->role === 'owner', 403);

        return response()->json(['settings' => $this->payload()]);
    }

    public function update(Request $request): JsonResponse
    {
        abort_unless($request->user()?->role === 'owner', 403);
        $data = $request->validate([
            'open_time' => ['required', 'date_format:H:i'],
            'close_time' => ['required', 'date_format:H:i'],
            'slot_minutes' => ['required', 'integer', 'min:15', 'max:240'],
            'quota_per_slot' => ['required', 'integer', 'min:1', 'max:20'],
        ]);

        $open = $this->minutes($data['open_time']);
        $close = $this->minutes($data['close_time']);
        if ($close <= $open) {
            throw ValidationException::withMessages(['close_time' => 'Jam tutup harus setelah jam buka.']);
        }
        if (($close - $open) < (int) $data['slot_minutes']) {
            throw ValidationException::withMessages(['slot_minutes' => 'Durasi slot melebihi rentang jam operasional.']);
        }

        $before = $this->payload();
        $now = now();
        DB::table('booking_settings')->where('id', 1)->update([
            'open_time' => $data['open_time'].':00',
            'close_time' => $data['close_time'].':00',
            'slot_minutes' => (int) $data['slot_minutes'],
            'quota_per_slot' => (int) $data['quota_per_slot'],
            'updated_by' => $request->user()->id,
            'updated_at' => $now,
        ]);
        $after = $this->payload();
        PilotAudit::record($request, 'booking.settings.update', 'booking', 1, $before, $after);

        return response()->json(['settings' => $after]);
    }

    public function payload(): array
    {
        $row = DB::table('booking_settings')->where('id', 1)->first();
        $open = substr((string) $row->open_time, 0, 5);
        $close = substr((string) $row->close_time, 0, 5);
        $openMinutes = $this->minutes($open);
        $closeMinutes = $this->minutes($close);

        return [
            'open_time' => $open,
            'close_time' => $close,
            'slot_minutes' => (int) $row->slot_minutes,
            'quota_per_slot' => (int) $row->quota_per_slot,
            'slot_count' => max(0, intdiv($closeMinutes - $openMinutes, (int) $row->slot_minutes)),
            'updated_at' => $row->updated_at,
        ];
    }

    private function minutes(string $time): int
    {
        [$hour, $minute] = array_map('intval', explode(':', $time));

        return $hour * 60 + $minute;
    }
}
