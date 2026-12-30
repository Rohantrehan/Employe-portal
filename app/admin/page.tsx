import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, KeyRound, ShieldCheck, ListChecks, BriefcaseBusiness, CalendarClock, ClipboardCheck, FileSignature, Palmtree, UserX, Users } from "lucide-react";
import { BarChart } from "@/components/charts/bar-chart";
import { BarList, ChartCard, Headline } from "@/components/charts/chart-card";
import { SERIES, formatValue } from "@/components/charts/chart-utils";
import { LineChart } from "@/components/charts/line-chart";
import { PageHeader, StatTile } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import { requireRole } from "@/lib/auth";
import { formatDate, formatINR, todayIST } from "@/lib/format";
import { daysUntil } from "@/lib/letters";
import { monthTitle } from "@/lib/payroll";

export const metadata: Metadata = { title: "Dashboard" };

type Dashboard = {
  today: string;
  year: number;
  kpis: { headcount: number; working: number; clocked_out: number; on_leave: number; not_in: number; off_today: number; late: number };
  pending: { leaves: number; overtime: number; swaps: number };
  trend: { d: string; expected: number; present: number; late: number; on_leave: number }[];
  leave_by_type: { name: string; code: string; days: number }[];
  leave_by_month: { m: number; days: number }[];
  avg_hours: { full_name: string; hours: number; days: number }[];
  avg_hours_month: number | null;
  overtime_by_month: { m: number; hours: number }[];
  payroll_by_month: { month: string; total: number; slips: number; published: number; paid: number }[];
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const shortDate = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const sum = (xs: number[]) => xs.reduce((a, b) => a + Number(b), 0);

export default async function AdminDashboard() {
  const { supabase, profile } = await requireRole("admin");
  const [{ data, error }, { count: fixCount }, { data: contractRows }, { data: taskRows }, { data: rotation }, { data: selfRows }] = await Promise.all([
    supabase.rpc("admin_dashboard"),
    supabase.from("clockout_fix_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase
      .from("contracts")
      .select("employee_id, starts_on, ends_on, profiles!contracts_employee_id_fkey(full_name, is_active, left_on)")
      .gte("ends_on", new Date(Date.parse(todayIST() + "T00:00:00Z") - 30 * 86_400_000).toISOString().slice(0, 10)),
    supabase.from("employee_tasks").select("employee_id, kind, owner, done_at, profiles!employee_tasks_employee_id_fkey(full_name, emp_code)"),
    supabase.rpc("vault_rotation_needed"),
    supabase.rpc("hr_self_approvals", { p_days: 60 }),
  ]);
  // HR may approve their own clock-out fixes and payment QR; the admin sees every one here.
  const selfApproved = (selfRows ?? []) as { kind: "clock_out" | "payment_qr"; employee_id: string; full_name: string; detail: string; decision: string; reviewed_at: string }[];
  const toRotate = (rotation ?? []) as { item_id: string; name: string; people: string[] }[];
  // Onboarding / offboarding lists that still have open steps.
  type TRow = { employee_id: string; kind: "onboarding" | "offboarding"; owner: string; done_at: string | null; profiles: { full_name: string; emp_code: string } | null };
  const openLists = Object.values(
    ((taskRows ?? []) as unknown as TRow[]).reduce<Record<string, { id: string; name: string; code: string; kind: TRow["kind"]; total: number; done: number; mine: number }>>((acc, t) => {
      const k = t.employee_id + t.kind;
      const g = (acc[k] ??= { id: t.employee_id, name: t.profiles?.full_name ?? "—", code: t.profiles?.emp_code ?? "", kind: t.kind, total: 0, done: 0, mine: 0 });
      g.total += 1;
      if (t.done_at) g.done += 1;
      else if (t.owner === "admin") g.mine += 1;
      return acc;
    }, {}),
  )
    .filter((g) => g.done < g.total)
    .sort((a, b) => (a.kind === b.kind ? a.code.localeCompare(b.code, undefined, { numeric: true }) : a.kind === "offboarding" ? -1 : 1));
  // Contracts that end within 30 days (or ended in the last 30) with no renewal and no exit recorded.
  const today0 = todayIST();
  type CRow = { employee_id: string; starts_on: string; ends_on: string; profiles: { full_name: string; is_active: boolean; left_on: string | null } | null };
  const cRows = (contractRows ?? []) as unknown as CRow[];
  const ending = cRows
    .filter((c) => c.profiles?.is_active && !c.profiles.left_on && c.starts_on <= today0 && daysUntil(today0, c.ends_on) <= 30)
    .filter((c) => !cRows.some((o) => o.employee_id === c.employee_id && o.starts_on > c.ends_on))
    .sort((a, b) => a.ends_on.localeCompare(b.ends_on));
  const fixes = fixCount ?? 0;
  const d = data as Dashboard | null;

  if (error || !d) {
    return (
      <>
        <PageHeader eyebrow="Admin panel" title={`Welcome, ${profile.full_name.split(" ")[0]}.`} />
        <p className="mt-8 text-sm text-brand">Could not load the dashboard: {error?.message ?? "no data"}</p>
      </>
    );
  }

  const k = d.kpis;
  const currentMonth = Number(d.today.slice(5, 7));
  const pendingTotal = d.pending.leaves + d.pending.overtime + d.pending.swaps + fixes;
  const expectedToday = k.headcount - k.off_today - k.on_leave;

  // Trend: skip days nobody was expected (Sundays, company holidays).
  const trend = d.trend.filter((t) => t.expected > 0 || t.present > 0);
  const trendExpected = sum(trend.map((t) => t.expected));
  const rate = trendExpected ? Math.round((sum(trend.map((t) => t.present)) / trendExpected) * 100) : null;

  const months = d.leave_by_month.filter((m) => m.m <= currentMonth);
  const otMonths = d.overtime_by_month.filter((m) => m.m <= currentMonth);
  const leaveYear = sum(d.leave_by_type.map((t) => t.days));
  const otYear = sum(otMonths.map((m) => m.hours));
  const payroll = d.payroll_by_month.map((p) => ({ ...p, total: Number(p.total) }));
  const payrollYear = sum(payroll.filter((p) => p.month.startsWith(String(d.year))).map((p) => p.total));

  return (
    <>
      <PageHeader
        eyebrow="Admin panel"
        title={`Welcome, ${profile.full_name.split(" ")[0]}.`}
        description={`Company-wide view of attendance, leave and payroll · ${formatDate(d.today)}`}
      />

      {/* ---------- Today ---------- */}
      <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Link href="/admin/today" className="block">
          <StatTile
            label="Working now"
            value={
              <>
                {k.working}
                <span className="text-lg font-bold text-body"> / {Math.max(expectedToday, 0)}</span>
              </>
            }
            sub={`${k.clocked_out} clocked out · ${k.late} late today`}
            icon={<BriefcaseBusiness />}
            tone="success"
          />
        </Link>
        <Link href="/admin/today" className="block">
          <StatTile label="Not clocked in" value={k.not_in} sub="Expected today, no clock-in yet" icon={<UserX />} tone={k.not_in ? "warning" : "brand"} />
        </Link>
        <Link href="/admin/leaves" className="block">
          <StatTile label="On leave today" value={k.on_leave} sub={k.off_today ? `${k.off_today} off / holiday` : "Approved leave"} icon={<Palmtree />} tone="info" />
        </Link>
        <Link href={fixes ? "/admin/today" : d.pending.leaves ? "/admin/leaves" : d.pending.overtime ? "/admin/overtime" : "/admin/holidays"} className="block">
          <StatTile
            label="Waiting for you"
            value={pendingTotal}
            sub={`${d.pending.leaves} leave · ${d.pending.overtime} extra hours · ${d.pending.swaps} swaps${fixes ? ` · ${fixes} clock-out` : ""}`}
            icon={<ClipboardCheck />}
            tone={pendingTotal ? "brand" : "dark"}
          />
        </Link>
      </div>

      {ending.length > 0 && (
        <section aria-label="Contracts ending soon" className="card mt-6 p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <FileSignature className="h-[18px] w-[18px] text-warning" />
            <h2 className="text-base font-bold tracking-[-0.01em] text-ink">Contracts ending soon</h2>
          </div>
          <p className="mt-0.5 text-sm text-body">Renew them to carry unused leave over, or record their exit. Without a renewal the leave lapses.</p>
          <ul className="mt-3 divide-y divide-line">
            {ending.map((c) => {
              const n = daysUntil(today0, c.ends_on);
              return (
                <li key={c.employee_id + c.ends_on}>
                  <Link href={`/admin/employees/${c.employee_id}#contract`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:text-brand">
                    <span className="font-semibold text-ink">{c.profiles?.full_name}</span>
                    <span className={n <= 7 ? "font-semibold text-warning" : "text-body"}>
                      {formatDate(c.ends_on)} · {n < 0 ? `ended ${-n} day${n === -1 ? "" : "s"} ago` : n === 0 ? "today" : `in ${n} day${n === 1 ? "" : "s"}`}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {selfApproved.length > 0 && (
        <section aria-label="Self-approved by HR" className="card mt-6 p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-[18px] w-[18px] text-warning" />
            <h2 className="text-base font-bold tracking-[-0.01em] text-ink">Self-approved by HR</h2>
          </div>
          <p className="mt-0.5 text-sm text-body">Clock-out fixes and payment QRs that HR approved for themselves in the last 60 days.</p>
          <ul className="mt-3 divide-y divide-line">
            {selfApproved.map((r, i) => (
              <li key={i}>
                <Link
                  href={r.kind === "clock_out" ? `/admin/employees/${r.employee_id}` : "/admin/payroll"}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm hover:text-brand"
                >
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-ink">{r.full_name}</span>
                    <Badge tone={r.kind === "clock_out" ? "info" : "dark"}>{r.kind === "clock_out" ? "Clock-out fix" : "Payment QR"}</Badge>
                    {r.kind === "clock_out" && <span className="text-body">{r.detail}</span>}
                  </span>
                  <span className="text-body">
                    {r.decision === "rejected" ? "Refused" : "Approved"} {formatDate(r.reviewed_at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {toRotate.length > 0 && (
        <section aria-label="Passwords to change" className="card mt-6 p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <KeyRound className="h-[18px] w-[18px] text-warning" />
            <h2 className="text-base font-bold tracking-[-0.01em] text-ink">Passwords to change</h2>
          </div>
          <p className="mt-0.5 text-sm text-body">Someone who saw these passwords no longer has access.</p>
          <ul className="mt-3 divide-y divide-line">
            {toRotate.map((r) => (
              <li key={r.item_id}>
                <Link href={`/admin/access/${r.item_id}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm hover:text-brand">
                  <span className="font-semibold text-ink">{r.name}</span>
                  <span className="text-body">seen by {r.people.join(", ")}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {openLists.length > 0 && (
        <section aria-label="Open checklists" className="card mt-6 p-5 sm:p-6">
          <div className="flex items-center gap-2">
            <ListChecks className="h-[18px] w-[18px] text-info" />
            <h2 className="text-base font-bold tracking-[-0.01em] text-ink">Open checklists</h2>
          </div>
          <p className="mt-0.5 text-sm text-body">Onboarding and offboarding steps that aren&apos;t finished yet.</p>
          <ul className="mt-3 divide-y divide-line">
            {openLists.map((g) => (
              <li key={g.id + g.kind}>
                <Link href={`/admin/employees/${g.id}#${g.kind}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-sm hover:text-brand">
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-ink">{g.name}</span>
                    <Badge tone={g.kind === "offboarding" ? "warning" : "info"}>{g.kind === "offboarding" ? "Offboarding" : "Onboarding"}</Badge>
                  </span>
                  <span className="text-body">
                    {g.done} of {g.total} done{g.mine ? <b className="font-semibold text-ink"> · {g.mine} for you</b> : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---------- Attendance ---------- */}
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Attendance, last 30 days"
          description="People present, late and on leave each working day"
          headline={rate != null && <Headline value={`${rate}%`} sub="attendance rate (present ÷ expected)" />}
          table={{
            columns: ["Date", "Expected", "Present", "Late", "On leave"],
            rows: trend.map((t) => [formatDate(t.d), t.expected, t.present, t.late, Number(t.on_leave)]),
          }}
        >
          {trend.length ? (
            <LineChart
              label="Attendance over the last 30 days"
              unit="count"
              series={[
                { key: "present", name: "Present", color: SERIES.blue },
                { key: "late", name: "Late", color: SERIES.orange },
                { key: "on_leave", name: "On leave", color: SERIES.aqua },
              ]}
              rows={trend.map((t) => ({
                label: formatDate(t.d),
                short: shortDate(t.d),
                values: { present: t.present, late: t.late, on_leave: Number(t.on_leave) },
              }))}
            />
          ) : (
            <p className="py-16 text-center text-sm text-body">No working days yet.</p>
          )}
        </ChartCard>

        <ChartCard
          title="Average hours per person"
          description="Closed days in the last 30 days"
          headline={<Headline value={d.avg_hours_month != null ? formatValue(Number(d.avg_hours_month), "hours") : "—"} sub="company average this month" />}
          table={{ columns: ["Employee", "Avg hours", "Days"], rows: d.avg_hours.map((a) => [a.full_name, formatValue(Number(a.hours), "hours"), a.days]) }}
        >
          <BarList
            unit="hours"
            items={d.avg_hours.map((a) => ({ label: a.full_name, value: Number(a.hours), note: `${a.days} ${a.days === 1 ? "day" : "days"}` }))}
            target={{ value: 8, label: "8h working day" }}
            empty="No completed days in the last 30 days."
          />
        </ChartCard>
      </div>

      {/* ---------- Leave ---------- */}
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <ChartCard
          title={`Leave taken in ${d.year}`}
          description="Approved days, by leave type"
          headline={<Headline value={formatValue(leaveYear, "days")} sub="so far this year" />}
          table={{ columns: ["Leave type", "Days"], rows: d.leave_by_type.map((t) => [t.name, Number(t.days)]) }}
          action={
            <Link href="/admin/leaves?tab=balances" className="inline-flex items-center gap-1 text-[12px] font-semibold text-body hover:text-brand">
              Balances <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          <BarList unit="days" items={d.leave_by_type.map((t) => ({ label: t.name, value: Number(t.days) }))} />
        </ChartCard>

        <ChartCard
          className="xl:col-span-2"
          title="Leave by month"
          description={`Approved leave days in ${d.year}, counted on the days they fall`}
          table={{ columns: ["Month", "Days"], rows: months.map((m) => [MONTHS_LONG[m.m - 1], Number(m.days)]) }}
        >
          <BarChart
            label={`Leave days per month in ${d.year}`}
            unit="days"
            data={months.map((m) => ({ label: `${MONTHS_LONG[m.m - 1]} ${d.year}`, short: MONTHS[m.m - 1], value: Number(m.days) }))}
          />
        </ChartCard>
      </div>

      {/* ---------- Extra hours & payroll ---------- */}
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <ChartCard
          title="Extra hours per month"
          description={`Approved extra hours in ${d.year}`}
          headline={<Headline value={formatValue(otYear, "hours")} sub="so far this year" />}
          table={{ columns: ["Month", "Hours"], rows: otMonths.map((m) => [MONTHS_LONG[m.m - 1], formatValue(Number(m.hours), "hours")]) }}
          action={
            <Link href="/admin/overtime" className="inline-flex items-center gap-1 text-[12px] font-semibold text-body hover:text-brand">
              Review <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          <BarChart
            label={`Approved extra hours per month in ${d.year}`}
            unit="hours"
            data={otMonths.map((m) => ({ label: `${MONTHS_LONG[m.m - 1]} ${d.year}`, short: MONTHS[m.m - 1], value: Number(m.hours) }))}
          />
        </ChartCard>

        <ChartCard
          title="Payroll cost"
          description="Net pay on saved payslips, last 12 months"
          headline={<Headline value={formatINR(payrollYear)} sub={`net pay on ${d.year} payslips`} />}
          table={{
            columns: ["Month", "Net pay", "Slips", "Paid"],
            rows: payroll.map((p) => [monthTitle(p.month), formatINR(p.total), p.slips, p.paid]),
          }}
          action={
            <Link href="/admin/payroll" className="inline-flex items-center gap-1 text-[12px] font-semibold text-body hover:text-brand">
              Payroll <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          }
        >
          <BarChart
            label="Payroll cost per month, last 12 months"
            unit="inr"
            data={payroll.map((p) => ({
              label: monthTitle(p.month),
              short: MONTHS[Number(p.month.slice(5, 7)) - 1],
              value: p.total,
              muted: p.slips > 0 && p.published < p.slips,
              extra: p.slips
                ? [
                    { label: "Payslips", value: String(p.slips) },
                    { label: "Published", value: String(p.published) },
                    { label: "Paid", value: String(p.paid) },
                  ]
                : [],
            }))}
          />
          <p className="mt-2 text-[11.5px] text-body">Lighter bars still have draft payslips.</p>
        </ChartCard>
      </div>

      <p className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-body">
        <Link href="/admin/employees" className="inline-flex items-center gap-1.5 font-semibold text-ink hover:text-brand">
          <Users className="h-4 w-4" /> {k.headcount} active {k.headcount === 1 ? "employee" : "employees"}
        </Link>
        <Link href="/admin/holidays" className="inline-flex items-center gap-1.5 font-semibold text-ink hover:text-brand">
          <CalendarClock className="h-4 w-4" /> Holiday calendar
        </Link>
      </p>
    </>
  );
}
