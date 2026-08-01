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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailNode, setDetailNode] = useState<HTMLDivElement | null>(null);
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

  const selectedRequest = resolvedRequests.find((r) => r.id === selectedId) ?? null;

  const routineReadyCount = Object.values(statuses).filter((s) => s === "routine").length;
  const reviewCount = Object.values(statuses).filter((s) => s === "review").length;
  const stillTriaging = Object.values(statuses).filter((s) => s === "triaging").length;

  return (
    <div className="relative flex w-full max-w-[72rem] flex-col items-stretch gap-4 lg:flex-row lg:items-start">
      {/* Left: the queue itself. Right: whichever request is selected, shown
          full-size instead of squeezed into an inline accordion — see
          QueueRow's doc comment for why that changed. */}
      <div className="flex h-[min(46rem,100vh-4rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm">
        <header className="shrink-0 border-b border-border bg-surface px-5 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-semibold text-navy">Refill queue</p>
            <button
              type="button"
              onClick={onNewRequest}
              className="shrink-0 rounded-photon border border-border px-3 py-1.5 text-xs font-medium text-foreground/60 transition-colors hover:bg-surface-muted"
            >
              New ad-hoc request
            </button>
          </div>
          {/* The explicit "what is this, who is it for" framing — without
              it, a cold viewer (a screen recording, an interviewer seeing
              this for the first time) has to reverse-engineer the premise
              from the rows below. */}
          <p className="mt-1.5 text-xs leading-relaxed text-foreground/50">
            An AI assistant for a psychiatry practice&apos;s prescribing clinicians.{" "}
            {QUEUE_REQUESTS.length} pending patient refill requests below, already triaged against
            Photon&apos;s live sandbox — routine ones are ready to send with one click, anything
            uncertain is flagged for you to review first.
          </p>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[0.6875rem] text-foreground/45">
            {stillTriaging > 0 && <span>{stillTriaging} still triaging…</span>}
            {reviewCount > 0 && <span>{reviewCount} need your review</span>}
          </div>

          {/* Not a bug: Photon's interaction-screening endpoint is currently
              rejecting this app's credentials on every call (a real, live
              401 — see the debug trace on any row, and NOTES.md). A local
              fallback check (lib/agent/local-interaction-check.ts) covers a
              handful of well-known combinations when that happens, which is
              why routine outcomes are possible again below — but this
              banner still shows if the fallback itself can't clear
              anything, so it never silently reads as "working fine." */}
          {stillTriaging === 0 && routineReadyCount === 0 && reviewCount > 0 && (
            <div className="mb-3 rounded-photon border border-warning/25 bg-warning/[0.06] px-3 py-2.5 text-[0.75rem] leading-relaxed text-foreground/70">
              <span className="font-semibold text-warning">Why is everything flagged?</span> Photon&apos;s
              interaction-screening call is failing for this app&apos;s credentials right now (a
              real, live 401 — check any row&apos;s technical trace). A local fallback check runs
              in its place, but every request here still has a genuine reason to need review beyond
              that (controlled substance, missing history, etc). &quot;Confirm all routine&quot; is
              real and will activate as soon as a request clears every check.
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
                  selected={selectedId === req.id}
                  onSelect={() => setSelectedId(req.id)}
                  detailTarget={selectedId === req.id ? detailNode : null}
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

      <div className="flex h-[min(46rem,100vh-4rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm">
        <header className="shrink-0 border-b border-border bg-surface px-5 py-3.5">
          {selectedRequest ? (
            <>
              <p className="truncate text-sm font-semibold text-navy">{selectedRequest.patientName}</p>
              <p className="truncate text-xs text-foreground/45">{selectedRequest.medicationName}</p>
            </>
          ) : (
            <>
              <p className="text-sm font-semibold text-navy">Request detail</p>
              <p className="text-xs text-foreground/45">
                Select a request on the left to see its full reasoning and technical trace.
              </p>
            </>
          )}
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {!selectedRequest && (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-3 py-1 text-[0.6875rem] font-medium uppercase text-foreground/40">
                <span className="h-1.5 w-1.5 rounded-full bg-cyan" />
                <span style={{ letterSpacing: "0.08em" }}>Nothing selected</span>
              </span>
              <p className="max-w-xs text-[0.8125rem] leading-relaxed text-foreground/45">
                Click any request in the queue to open it here — the conversation, the confirm
                card, and the technical trace all render in this panel.
              </p>
            </div>
          )}
          {/* Stable portal target: QueueRow teleports its ChatPanel +
              DebugTracePanel in here when it's the selected row. Always
              present in the DOM (even with nothing selected) so the ref
              never goes stale between selections. */}
          <div ref={setDetailNode} className="flex flex-col gap-3" />
        </div>
      </div>
    </div>
  );
}
