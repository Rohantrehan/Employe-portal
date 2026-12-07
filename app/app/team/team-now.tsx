"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Circle, Phone, Search, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Avatar, EmptyState } from "@/components/ui/misc";
import { Tabs } from "@/components/ui/tabs";
import { type AttendanceStatus, type DayKind, dayBadge, formatTime } from "@/lib/attendance";
import { formatPhone } from "@/lib/format";

export type TeamNowRow = {
  id: string;
  name: string;
  code: string;
  designation: string | null;
  avatar: string | null;
  phone: string | null;
  day_kind: DayKind;
  day_label: string | null;
  clock_in: string | null;
  clock_out: string | null;
  status: AttendanceStatus | null;
  is_late: boolean | null;
  shift: string | null;
  /** Today's tasks: planned at clock-in, plus extra ones added at clock-out. */
  tasks: { id: string; title: string; planned: boolean; done: boolean }[];
};

type Filter = "all" | "working" | "missing" | "done" | "away";

function bucket(r: TeamNowRow): Exclude<Filter, "all"> {
  if (r.clock_in && !r.clock_out && r.status !== "missed_clock_out") return "working";
  if (r.clock_in) return "done";
  if (r.day_kind === "working" || r.day_kind === "half_leave") return "missing";
  return "away";
}

export function TeamNow({ rows }: { rows: TeamNowRow[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");

  // Live: refresh every minute.
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 60_000);
    return () => clearInterval(t);
  }, [router]);

  const counts = { all: rows.length, working: 0, missing: 0, done: 0, away: 0 };
  rows.forEach((r) => counts[bucket(r)]++);

  const n = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) => (filter === "all" || bucket(r) === filter) && (!n || [r.name, r.code, r.designation ?? "", r.phone ?? ""].some((v) => v.toLowerCase().includes(n))),
  );

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={filter}
          onChange={(v) => setFilter(v as Filter)}
          items={[
            { value: "all", label: "All", count: counts.all },
            { value: "working", label: "Working", count: counts.working },
            { value: "missing", label: "Not in", count: counts.missing },
            { value: "done", label: "Clocked out", count: counts.done },
            { value: "away", label: "Leave / off", count: counts.away },
          ]}
        />
        <label className="relative block">
          <span className="sr-only">Search</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-body" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search people"
            className="h-10 w-full rounded-full border border-line bg-white pl-10 pr-4 text-sm outline-none transition focus:border-brand focus:ring-4 focus:ring-tint sm:w-60"
          />
        </label>
      </div>

      {shown.length === 0 ? (
        <Card className="mt-4">
          <EmptyState icon={<Users />} title="Nobody here" description="No one matches this filter." />
        </Card>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((r) => {
            const badge = dayBadge(r, true);
            return (
              <Card key={r.id} className="flex flex-col gap-4 p-5">
                <div className="flex items-start gap-3">
                  <Avatar name={r.name} src={r.avatar} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-ink">{r.name}</p>
                    <p className="truncate text-sm text-body">
                      {r.code}
                      {r.designation ? ` · ${r.designation}` : ""}
                    </p>
                  </div>
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                </div>

                <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-app px-4 py-3 text-sm">
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-body">In</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {formatTime(r.clock_in)}
                      {r.is_late && <span className="ml-1.5 text-xs font-semibold text-warning">late</span>}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-body">Out</dt>
                    <dd className="mt-0.5 font-semibold text-ink">{formatTime(r.clock_out)}</dd>
                  </div>
                  {r.shift && (
                    <div className="col-span-2">
                      <dt className="text-xs font-semibold uppercase tracking-wide text-body">Hours</dt>
                      <dd className="mt-0.5 font-semibold text-ink">{r.shift}</dd>
                    </div>
                  )}
                </dl>

                {r.tasks.length > 0 ? (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-body">
                      Tasks · {r.tasks.filter((t) => t.done).length}/{r.tasks.length} done
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {r.tasks.map((t) => (
                        <li key={t.id} className="flex items-start gap-2 text-sm">
                          {t.done ? (
                            <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="Done" />
                          ) : (
                            <Circle className="mt-0.5 h-4 w-4 shrink-0 text-line" aria-label="Not done" />
                          )}
                          <span className={t.done ? "text-body line-through decoration-line" : "text-ink"}>
                            {t.title}
                            {!t.planned && <span className="ml-1.5 text-xs font-semibold text-body">(extra)</span>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  r.clock_in && <p className="text-sm text-body">No tasks added.</p>
                )}

                {r.phone ? (
                  <a
                    href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}
                    className="flex items-center justify-center gap-2 rounded-full border border-line px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-app"
                  >
                    <Phone className="h-4 w-4" /> {formatPhone(r.phone)}
                  </a>
                ) : (
                  <p className="rounded-full border border-dashed border-line px-4 py-2.5 text-center text-sm text-body">No phone number</p>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
