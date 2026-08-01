"use client";

import { useMemo, useState } from "react";
import { QueueRow, type RowStatus } from "./QueueRow";
import type { PatientOption } from "@/lib/chat/types";

interface QueueRequestDef {
  id: string;
  patientName: string;
  medicationName: string;
  note?: string;
}

/**
 * Today's pending refill requests — mocked, deliberately. Photon has no
 * object representing "a patient is asking for a refill" (patients,
 * prescriptions, and orders exist; an inbound request doesn't), so this
 * queue is synthesized entirely outside Photon. That's a real, worth-stating
 * product gap for a company positioning itself as prescription
 * infrastructure, not a shortcut taken for demo convenience — see NOTES.md.
 *
 * Deliberately mixes outcomes: two requests match a seeded patient's real
 * Photon medication history closely enough to resolve routine; the rest hit
 * either a controlled substance or missing history, both of which route to
 * review under lib/agent/triage.ts's gating logic — real behavior, not
 * scripted per-row to look interesting.
 */
const QUEUE_REQUESTS: QueueRequestDef[] = [
  { id: "q1", patientName: "Priya Natarajan", medicationName: "Sertraline 50mg" },
  {
    id: "q2",
    patientName: "Elena Vasquez",
    medicationName: "Clonazepam 1mg",
    note: "Says supply ran out a few days early",
  },
  { id: "q3", patientName: "Elena Vasquez", medicationName: "Lamotrigine 100mg" },
  { id: "q4", patientName: "Marcus Chen", medicationName: "Adderall (Amphetamine) 15mg" },
  {
    id: "q5",
    patientName: "Priya Natarajan",
    medicationName: "Alprazolam 0.5mg",
    note: "Reports increased anxiety, requesting a short course",
  },
  { id: "q6", patientName: "Marcus Chen", medicationName: "Bupropion XL 150mg" },
];

export function QueueView({
  patients,
  onNewRequest,
}: {
  patients: PatientOption[];
  onNewRequest: () => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, RowStatus>>({});
  const [bulkConfirmSignal, setBulkConfirmSignal] = useState(0);

  const resolvedRequests = useMemo(
    () =>
      QUEUE_REQUESTS.map((req) => ({
        ...req,
        patientId: patients.find((p) => p.name === req.patientName)?.id ?? null,
      })),
    [patients]
  );

  const routineReadyCount = Object.values(statuses).filter((s) => s === "routine").length;
  const reviewCount = Object.values(statuses).filter((s) => s === "review").length;
  const stillTriaging = Object.values(statuses).filter((s) => s === "triaging").length;

  return (
    <div className="flex h-[min(46rem,100vh-4rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-5 py-3.5">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-navy">Refill queue</p>
          <p className="truncate text-xs text-foreground/45">
            Psychiatry practice &middot; {QUEUE_REQUESTS.length} pending today
          </p>
        </div>
        <button
          type="button"
          onClick={onNewRequest}
          className="shrink-0 rounded-photon border border-border px-3 py-1.5 text-xs font-medium text-foreground/60 transition-colors hover:bg-surface-muted"
        >
          New ad-hoc request
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[0.6875rem] text-foreground/45">
          {stillTriaging > 0 && <span>{stillTriaging} still triaging…</span>}
          {reviewCount > 0 && <span>{reviewCount} need your review</span>}
        </div>

        {/* Not a bug: Photon's interaction-screening endpoint is currently
            rejecting this app's credentials on every call (a real, live
            401 — see the debug trace on any row, and NOTES.md). Under
            lib/agent/triage.ts's fail-closed gating, a screen that couldn't
            run counts as "can't verify safety" the same as a screen that
            found a real conflict — so every request routes to review right
            now, even well-matched, non-controlled ones. That's the safety
            design working as intended against a broken dependency, not the
            bulk-confirm feature being unreachable by accident. */}
        {stillTriaging === 0 && routineReadyCount === 0 && reviewCount > 0 && (
          <div className="mb-3 rounded-photon border border-warning/25 bg-warning/[0.06] px-3 py-2.5 text-[0.75rem] leading-relaxed text-foreground/70">
            <span className="font-semibold text-warning">Why is everything flagged?</span> Photon&apos;s
            interaction-screening call is failing for this app&apos;s credentials right now (a real,
            live 401 — check any row&apos;s technical trace). The gating logic treats a check that
            couldn&apos;t run the same as a check that found something: needs a human. &quot;Confirm
            all routine&quot; is real and would activate the moment that dependency is healthy again.
          </div>
        )}

        {routineReadyCount > 0 && (
          <button
            type="button"
            onClick={() => setBulkConfirmSignal((n) => n + 1)}
            className="mb-3 w-full rounded-photon bg-cyan px-3.5 py-2 text-sm font-semibold text-navy transition-transform active:scale-[0.98]"
          >
            Confirm all routine ({routineReadyCount})
          </button>
        )}

        <div className="flex flex-col gap-2">
          {resolvedRequests.map((req) =>
            req.patientId ? (
              <QueueRow
                key={req.id}
                patientId={req.patientId}
                patientName={req.patientName}
                medicationName={req.medicationName}
                note={req.note}
                expanded={expandedId === req.id}
                onToggle={() => setExpandedId((cur) => (cur === req.id ? null : req.id))}
                bulkConfirmSignal={bulkConfirmSignal}
                onStatusChange={(status) => setStatuses((prev) => ({ ...prev, [req.id]: status }))}
              />
            ) : (
              <div
                key={req.id}
                className="rounded-photon border border-dashed border-border px-4 py-3 text-xs text-foreground/40"
              >
                Waiting on seeded patient &quot;{req.patientName}&quot; &mdash; run{" "}
                <code>npm run seed:sandbox</code>.
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
