import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Briefcase, CheckCheck, Plane, UserX } from "lucide-react";
import { PageHeader, StatTile } from "@/components/ui/misc";
import { requireRole } from "@/lib/auth";
import type { AttendanceStatus, DayKind } from "@/lib/attendance";
import { TeamNow, type TeamNowRow } from "./team-now";

export const metadata: Metadata = { title: "Team today" };
export const dynamic = "force-dynamic";

/** Managers only: who is working right now, with their phone numbers. */
export default async function TeamTodayPage() {
  const { supabase, profile } = await requireRole("employee");
  if (!profile.is_manager) notFound();

  const { data, error } = await supabase.rpc("team_now");
  const rows = ((data ?? []) as Record<string, unknown>[]).map(
    (r): TeamNowRow => ({
      id: r.employee_id as string,
      name: r.full_name as string,
      code: r.emp_code as string,
      designation: (r.designation as string | null) ?? null,
      avatar: (r.avatar_url as string | null) ?? null,
      phone: (r.phone as string | null) ?? null,
      day_kind: r.day_kind as DayKind,
      day_label: (r.day_label as string | null) ?? null,
      clock_in: (r.clock_in as string | null) ?? null,
      clock_out: (r.clock_out as string | null) ?? null,
      status: (r.status as AttendanceStatus | null) ?? null,
      is_late: (r.is_late as boolean | null) ?? null,
      shift: r.shift_start && r.shift_end ? `${r.shift_start}–${r.shift_end}` : null,
      tasks: ((r.tasks as TeamNowRow["tasks"] | null) ?? []).map((t) => ({ id: t.id, title: t.title, planned: t.planned, done: t.done })),
    }),
  );

  const working = rows.filter((r) => r.clock_in && !r.clock_out && r.status !== "missed_clock_out").length;
  const done = rows.filter((r) => r.clock_in && (r.clock_out || r.status === "missed_clock_out")).length;
  const notIn = rows.filter((r) => !r.clock_in && (r.day_kind === "working" || r.day_kind === "half_leave")).length;
  const away = rows.length - working - done - notIn;

  return (
    <>
      <PageHeader eyebrow="Manager" title="Team today" description="Who is working right now, and how to reach them. Updates every minute." />

      {error && <p className="mt-6 rounded-2xl bg-tint-2 px-4 py-3 text-sm font-medium text-brand">Could not load the team. Try again in a moment.</p>}

      <div className="mt-8 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Working now" value={working} icon={<Briefcase />} tone="success" />
        <StatTile label="Not clocked in" value={notIn} icon={<UserX />} tone="brand" />
        <StatTile label="Clocked out" value={done} icon={<CheckCheck />} tone="dark" />
        <StatTile label="Leave / off" value={away} icon={<Plane />} tone="info" />
      </div>

      <div className="mt-6">
        <TeamNow rows={rows} />
      </div>
    </>
  );
}
