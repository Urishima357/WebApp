<?php

namespace App\Modules\Workshop;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PilotSummary
{
    public function __invoke(Request $request)
    {
        abort_unless($request->user()->role === 'owner', 403);

        $work = DB::table('work_orders')->selectRaw('status, COUNT(*) as total')
            ->groupBy('status')->pluck('total', 'status');
        $parts = DB::table('catalog')->where('kind', 'part')
            ->selectRaw('COUNT(*) as total, COUNT(CASE WHEN balance = 0 THEN 1 END) as out_of_stock')
            ->first();

        return [
            'work_by_status' => (object) $work->map(fn ($total) => (int) $total)->all(),
            'part_types' => (int) $parts->total,
            'out_of_stock' => (int) $parts->out_of_stock,
            'receipt_drafts' => DB::table('receipts')->whereNull('finalized_at')->count(),
            'sales_days' => $this->salesDays(),
        ];
    }

    private function salesDays(): array
    {
        // Invoices are written with now() in the application's timezone (WIB by default).
        $today = now()->startOfDay();
        $start = $today->copy()->subDays(89);
        $daily = DB::table('invoices')
            ->where('paid_at', '>=', $start)->where('paid_at', '<', $today->copy()->addDay())
            ->selectRaw('DATE(paid_at) as day, SUM(total) as amount, COUNT(*) as invoices')
            ->groupByRaw('DATE(paid_at)')->get()->keyBy('day');

        $days = [];
        for ($day = $start; $day <= $today; $day->addDay()) {
            $date = $day->toDateString();
            $days[] = [
                'date' => $date,
                'amount' => (int) ($daily[$date]->amount ?? 0),
                'invoices' => (int) ($daily[$date]->invoices ?? 0),
            ];
        }

        return $days;
    }
}
