<?php

namespace App\Modules\Customer;

use App\Modules\Audit\PilotAudit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PilotContactSettings
{
    public function contact(): JsonResponse
    {
        return response()->json($this->payload());
    }

    public function show(Request $request): JsonResponse
    {
        abort_unless($request->user()?->role === 'owner', 403);

        return response()->json(['settings' => $this->payload()]);
    }

    public function update(Request $request): JsonResponse
    {
        abort_unless($request->user()?->role === 'owner', 403);
        $data = $request->validate([
            'whatsapp_number' => ['nullable', 'string', 'max:30'],
        ], [
            'whatsapp_number.max' => 'Nomor WhatsApp maksimal 30 karakter.',
        ]);
        $number = $this->normalize($data['whatsapp_number'] ?? null);

        $before = $this->payload();
        DB::table('contact_settings')->where('id', 1)->update([
            'whatsapp_number' => $number,
            'updated_by' => $request->user()->id,
            'updated_at' => now(),
        ]);
        $after = $this->payload();
        PilotAudit::record($request, 'contact.settings.update', 'contact', 1, $before, $after);

        return response()->json(['settings' => $after]);
    }

    public function payload(): array
    {
        $row = DB::table('contact_settings')->where('id', 1)->first();
        $number = $row?->whatsapp_number ?: null;

        return [
            'whatsapp_number' => $number,
            'whatsapp_display' => $number ? $this->display($number) : null,
            'whatsapp_url' => $number ? 'https://wa.me/'.$number : null,
        ];
    }

    private function normalize(?string $value): ?string
    {
        $value = trim((string) $value);
        if ($value === '') {
            return null;
        }
        $digits = preg_replace('/\D+/', '', $value);
        if (str_starts_with($digits, '0')) {
            $digits = '62'.substr($digits, 1);
        } elseif (str_starts_with($digits, '8')) {
            $digits = '62'.$digits;
        }
        $valid = str_starts_with($digits, '628')
            && strlen($digits) >= 10
            && strlen($digits) <= 15;
        if (!$valid) {
            throw ValidationException::withMessages([
                'whatsapp_number' => 'Nomor WhatsApp tidak valid. Gunakan format 08xx atau 628xx.',
            ]);
        }

        return $digits;
    }

    private function display(string $number): string
    {
        $local = substr($number, 2);

        return '+62 '.substr($local, 0, 3).'-'.substr($local, 3, 4).'-'.substr($local, 7);
    }
}
