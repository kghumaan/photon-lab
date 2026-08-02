"use client";

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { QueueRow, type RowStatus } from "./QueueRow";
import { QueueRowSkeleton } from "./QueueRowSkeleton";
import { ClinicianViewBadge } from "./ClinicianViewBadge";
import { ExplainerPanel } from "./ExplainerPanel";
import { DebugTracePanel } from "@/components/chat/DebugTracePanel";
import type { PatientOption } from "@/lib/chat/types";

interface QueueRequestDef {
  id: string;
  patientName: string;
  medicationName: string;
  note?: string;
}

/**
 * Today's pending refill requests - mocked, deliberately. Photon has no
 * object representing "a patient is asking for a refill" (patients,
 * prescriptions, and orders exist; an inbound request doesn't), so this
 * queue is synthesized entirely outside Photon. That's a real, worth-stating
 * product gap for a company positioning itself as prescription
 * infrastructure, not a shortcut taken for demo convenience - see NOTES.md.
 *
 * Deliberately mixes outcomes: two requests match a seeded patient's real
 * Photon medication history closely enough to clear every check except the
 * one Photon can't answer at all (refills-remaining / days-supply - also in
 * NOTES.md); the rest hit either a controlled substance or missing history.
 * Real behavior, not scripted per-row to look interesting.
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

const PANEL_TRANSITION = { type: "spring" as const, bounce: 0, duration: 0.35 };

export function QueueView({
  patients,
  loadingPatients,
  onNewRequest,
}: {
  patients: PatientOption[];
  loadingPatients: boolean;
  onNewRequest: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chatNode, setChatNode] = useState<HTMLDivElement | null>(null);
  const [traceNode, setTraceNode] = useState<HTMLDivElement | null>(null);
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
    // layout="position" (not the default, which also animates scale): with
    // no chat/trace panel open, this box is only as wide as the queue
    // column, so the page's centering lands it dead center. Opening a
    // request grows it to fit three columns, which the page then re-centers
    // around - layout="position" smoothly interpolates that shift (reading
    // as "the queue slides left") without stretching/distorting the queue
    // column's own contents while the width itself changes.
    <motion.div
      layout="position"
      transition={PANEL_TRANSITION}
      className="relative flex w-full flex-col items-stretch gap-4 lg:inline-flex lg:w-auto lg:flex-row lg:items-start"
    >
      {/* Always visible now, not conditional on selection - the technical
          trace lives in its bottom section (see ExplainerPanel), and that
          needs somewhere to render regardless of whether a request is open.
          Only the chat column below still mounts/unmounts on selection. */}
      <ExplainerPanel
        title="What is this?"
        who="Prescribing clinicians at a psychiatry practice - the people who'd otherwise be manually reviewing each refill request."
        what="Reviewing today's incoming refill requests. Each one is already checked against Photon's records (allergies, interactions, controlled-substance rules) - routine ones are ready to send with one click, anything uncertain is flagged for you to decide."
        trace={
          selectedId ? (
            <div ref={setTraceNode} className="flex min-h-0 flex-1 flex-col" />
          ) : (
            <DebugTracePanel items={[]} />
          )
        }
      />

      {/* Column 1: the queue itself - always visible. */}
      <div className="flex h-[75vh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm lg:h-[min(46rem,100vh-4rem)] lg:w-[36rem]">
        <header className="shrink-0 border-b border-border bg-surface px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold text-navy">Refill Queue</p>
                <ClinicianViewBadge label="Clinician queue" />
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-foreground/50">
                {`${QUEUE_REQUESTS.length} pending patient refill requests, pre-triaged against Photon's sandbox.`}
              </p>
            </div>
            <button
              type="button"
              onClick={onNewRequest}
              className="shrink-0 cursor-pointer rounded-photon bg-cyan px-5 py-2.5 text-sm font-semibold text-navy shadow-sm transition-transform hover:brightness-95 active:scale-[0.97]"
            >
              New request
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[0.6875rem] text-foreground/45">
            {stillTriaging > 0 && <span>{stillTriaging} still triaging…</span>}
            {reviewCount > 0 && <span>{reviewCount} need your review</span>}
          </div>

          {routineReadyCount > 0 && (
            <button
              type="button"
              onClick={() => setBulkConfirmSignal((n) => n + 1)}
              className="mb-3 w-full cursor-pointer rounded-photon bg-cyan px-3.5 py-2 text-sm font-semibold text-navy transition-transform active:scale-[0.98]"
            >
              Confirm all routine ({routineReadyCount})
            </button>
          )}

          <div className="flex flex-col gap-2">
            {loadingPatients
              ? QUEUE_REQUESTS.map((req) => <QueueRowSkeleton key={req.id} />)
              : resolvedRequests.map((req) =>
                  req.patientId ? (
                    <QueueRow
                      key={req.id}
                      patientId={req.patientId}
                      patientName={req.patientName}
                      medicationName={req.medicationName}
                      note={req.note}
                      selected={selectedId === req.id}
                      onSelect={() => setSelectedId(req.id)}
                      chatTarget={selectedId === req.id ? chatNode : null}
                      traceTarget={selectedId === req.id ? traceNode : null}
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

        {/* Footer, not inline above the list: this only shows once every
            request has settled with nothing routine, and it used to sit
            above the rows - meaning the list itself shifted down the
            instant it appeared. Pinned here, the list's position never
            moves regardless of whether this banner is showing. */}
        {stillTriaging === 0 && routineReadyCount === 0 && reviewCount > 0 && (
          <div className="shrink-0 border-t border-warning/20 bg-warning/[0.05] px-4 py-2.5 text-[0.6875rem] leading-relaxed text-foreground/60">
            <span className="font-semibold text-warning">Why is everything flagged? </span>
            Photon&apos;s interaction check is returning 401 for this app - logged as feedback to
            provide to the Photon dev team. A local fallback covers it, but everything here still
            has another real reason to need review too.
          </div>
        )}
      </div>

      {/* Column 3: chat, only once a request is selected. Keyed by a
          constant, not selectedId: switching directly between two
          already-open requests must NOT remount this element - the portal
          target div below lives inside it, and a remount means the newly
          selected row's ref-attach can race the previously selected row's
          delayed ref-cleanup (AnimatePresence keeps the old element mounted
          through its exit animation), with the cleanup firing last and
          nulling out a target that's actually still current. Keeping one
          stable identity means switching rows only ever updates content,
          and the enter/exit animation is reserved for actually opening or
          closing the panel. mode="popLayout": without it, the exiting panel
          stays in normal flow (still taking up its column's width) for the
          whole exit animation, so the container's layout="position" recenter
          only starts AFTER the fade-out finishes - closing reads as two
          steps instead of one smooth motion. popLayout pulls the exiting
          panel out of flow immediately (position: absolute) so the recenter
          and the fade-out happen at the same time, matching how opening
          already looks (both happen together there too, since the new
          panel's box exists in the layout the instant it mounts). */}
      <AnimatePresence mode="popLayout">
        {selectedId && (
          <motion.div
            key="chat-panel"
            initial={{ opacity: 0, x: -16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16 }}
            transition={PANEL_TRANSITION}
            className="flex h-[75vh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm lg:h-[min(46rem,100vh-4rem)] lg:w-[36rem]"
          >
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-5 py-3.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-navy">
                  {selectedRequest?.patientName}
                </p>
                <p className="truncate text-xs text-foreground/45">
                  {selectedRequest?.medicationName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close request detail"
                className="shrink-0 cursor-pointer rounded-full p-1.5 text-foreground/40 transition-colors hover:bg-surface-muted hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </header>
            <div ref={setChatNode} className="flex min-h-0 flex-1 flex-col" />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
