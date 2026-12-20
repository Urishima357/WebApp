<?php

namespace App\Modules\Workshop;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class PilotSummary
{
    public function __invoke(Request $request)
    {
        abort_unless($request->user()->role === 'owner', 403);
        return DB::transaction(function () {
            $work = [];
            $decisions = ['pending' => 0, 'disetujui' => 0, 'ditolak' => 0];
            $rows = DB::table('work_orders as w')->leftJoin('approvals as a', function ($join) {
                $join->on('a.work_order_id', '=', 'w.id')->on('a.version', '=', 'w.version');
            })->selectRaw('w.status, a.decision, COUNT(*) as total')->groupBy('w.status', 'a.decision')->get();
            foreach ($rows as $row) {
                $work[$row->status] = ($work[$row->status] ?? 0) + (int) $row->total;
                $decision = $row->decision ?? 'pending';
                if ($row->status === 'Menunggu Persetujuan' && isset($decisions[$decision])) {
                    $decisions[$decision] += (int) $row->total;
                }
            }
            $parts = DB::table('catalog')->where('kind', 'part')
                ->selectRaw('COUNT(*) as total, COUNT(CASE WHEN balance = 0 THEN 1 END) as out_of_stock')->first();
            $days = $this->financialDays();

            return [
                'work_by_status' => (object) $work,
                'approval_by_decision' => $decisions,
                'part_types' => (int) $parts->total,
                'out_of_stock' => (int) $parts->out_of_stock,
                'receipt_drafts' => DB::table('receipts')->whereNull('finalized_at')->whereNull('cancelled_at')->count(),
                'financial_days' => $days,
                'sales_days' => array_map(fn ($day) => ['date' => $day['date'],
                    'amount' => (int) $day['income'], 'invoices' => $day['paid_invoices']], $days),
            ];
        });
    }

    private function financialDays(): array
    {
        // Existing invoice and handover timestamps are written in the app's WIB calendar.
        // paid_on is an explicit local date, not the upload time or receipt finalization time.
        $today = now('Asia/Jakarta')->startOfDay();
        $start = $today->copy()->subDays(89);
        $end = $today->copy()->addDay();
        // Cast in SQL so even amounts beyond PHP/JavaScript's exact numeric range remain strings.
        $amount = DB::getDriverName() === 'sqlite' ? 'CAST(SUM(%s) AS TEXT)' : 'CAST(SUM(%s) AS CHAR)';
        $income = DB::table('invoices')->where('paid_at', '>=', $start)->where('paid_at', '<', $end)
            ->selectRaw('DATE(paid_at) as day, '.sprintf($amount, 'total').' as amount, COUNT(*) as invoices')
            ->groupByRaw('DATE(paid_at)')->get()->keyBy('day');
        $expense = DB::table('expenses')->whereNull('voided_at')->whereBetween('paid_on', [$start->toDateString(), $today->toDateString()])
            ->selectRaw('paid_on as day, '.sprintf($amount, 'amount').' as amount, COUNT(*) as expenses')
            ->groupBy('paid_on')->get()->keyBy('day');
        $completed = DB::table('work_orders')->where('status', 'Selesai')->where('handed_over_at', '>=', $start)->where('handed_over_at', '<', $end)
            ->selectRaw('DATE(handed_over_at) as day, COUNT(*) as completed')
            ->groupByRaw('DATE(handed_over_at)')->get()->keyBy('day');

        $days = [];
        for ($day = $start; $day <= $today; $day->addDay()) {
            $date = $day->toDateString();
            $days[] = [
                'date' => $date,
                'income' => $income[$date]->amount ?? '0',
                'expense' => $expense[$date]->amount ?? '0',
                'paid_invoices' => (int) ($income[$date]->invoices ?? 0),
                'expenses' => (int) ($expense[$date]->expenses ?? 0),
                'completed_orders' => (int) ($completed[$date]->completed ?? 0),
            ];
        }
        return $days;
    }
}
