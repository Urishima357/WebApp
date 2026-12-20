export type FinancialDay = {
  date: string;
  income: string;
  expense: string;
  paid_invoices: number;
  expenses: number;
  completed_orders: number;
};

export const expenseCategories = {
  supplier: "Pembayaran pemasok",
  payroll: "Gaji dan upah",
  utilities: "Listrik, air, dan internet",
  rent: "Sewa",
  other: "Biaya lainnya",
} as const;

export type ExpenseCategory = keyof typeof expenseCategories;
export const maxExpense = 1_000_000_000_000n;
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const localCalendar = new Intl.DateTimeFormat("en", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Jakarta" });

export const integer = new Intl.NumberFormat("id-ID");
export const formatRupiah = (value: bigint | string) => rupiah.format(typeof value === "string" ? BigInt(value) : value);
export const calendarLabel = (value: string, brief = false) =>
  (brief ? shortDate : longDate).format(new Date(`${value}T00:00:00Z`));

export function jakartaDay(value = new Date()) {
  const parts = Object.fromEntries(localCalendar.formatToParts(value).map(({ type, value: part }) => [type, part]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function parseExpenseAmount(text: string): string | undefined {
  if (!/^[0-9]{1,13}$/.test(text)) return;
  const amount = BigInt(text);
  if (amount > 0n && amount <= maxExpense) return amount.toString();
}

export function readFinancialDays(value: unknown): FinancialDay[] | undefined {
  if (!Array.isArray(value) || value.length !== 90) return;
  const dayMilliseconds = 86_400_000;
  let timestamp: number | undefined;
  for (const day of value) {
    if (!day || typeof day.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) return;
    const date = new Date(`${day.date}T00:00:00Z`);
    const next = date.getTime();
    if (!Number.isFinite(next) || date.toISOString().slice(0, 10) !== day.date ||
        (timestamp !== undefined && next - timestamp !== dayMilliseconds)) return;
    if ([day.income, day.expense].some((v) => typeof v !== "string" || !/^[0-9]{1,38}$/.test(v))) return;
    if ([day.paid_invoices, day.expenses, day.completed_orders].some((n) => !Number.isSafeInteger(n) || n < 0)) return;
    timestamp = next;
  }
  return value;
}

export function periodTotals(days: readonly FinancialDay[]) {
  let income = 0n, expense = 0n, invoices = 0, expenses = 0, completed = 0;
  for (const day of days) {
    income += BigInt(day.income);
    expense += BigInt(day.expense);
    invoices += day.paid_invoices;
    expenses += day.expenses;
    completed += day.completed_orders;
  }
  return { income, expense, net: income - expense, invoices, expenses, completed };
}

export function axisStep(peak: bigint): bigint {
  const target = (peak + 3n) / 4n || 1n;
  const base = 10n ** BigInt(target.toString().length - 1);
  return base * ([1n, 2n, 5n, 10n].find((step) => base * step >= target) ?? 10n);
}

// Only geometry becomes a number. Rupiah readouts and totals stay exact integers.
export function plotFraction(amount: bigint, maximum: bigint) {
  return maximum > 0n ? Number(amount * 100_000n / maximum) / 100_000 : 0;
}
