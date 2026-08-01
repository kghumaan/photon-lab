"use client";

import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { DebugTracePanel } from "@/components/chat/DebugTracePanel";
import { useTriageSession } from "@/components/chat/useTriageSession";
import type { ChatItem } from "@/lib/chat/types";

export type RowStatus = "triaging" | "routine" | "review" | "confirmed" | "declined" | "error";

function findConfirmItem(items: ChatItem[]) {
  return [...items].reverse().find((i): i is Extract<ChatItem, { kind: "confirm" }> => i.kind === "confirm");
}

function deriveStatus(items: ChatItem[], isRunning: boolean): RowStatus {
  const confirm = findConfirmItem(items);
  if (confirm) {
    if (confirm.status === "confirmed") return "confirmed";
    if (confirm.status === "declined") return "declined";
    return confirm.riskLevel === "review" ? "review" : "routine";
  }
  if (isRunning) return "triaging";
  // A run finished with messages but never produced a confirm card — the
  // only way triage.ts exits without one is its early fatal bail-out (e.g.
  // patient id not found).
  return items.length > 0 ? "error" : "triaging";
}

const STATUS_META: Record<RowStatus, { label: string; className: string }> = {
  triaging: { label: "Triaging…", className: "bg-surface-muted text-foreground/50" },
  routine: { label: "Routine — ready", className: "bg-navy/10 text-navy" },
  review: { label: "Needs review", className: "bg-warning/10 text-warning" },
  confirmed: { label: "Sent", className: "bg-navy/10 text-navy" },
  declined: { label: "Declined", className: "bg-foreground/10 text-foreground/50" },
  error: { label: "Error", className: "bg-warning/10 text-warning" },
};

/**
 * One row in the refill queue: auto-triages itself on mount (this is the
 * "your queue triages itself" beat — a clinic doesn't process refills one at
 * a time, it processes a batch), and reports its own status up to QueueView
 * for the bulk-confirm count.
 *
 * The row itself is just a compact button — full detail (the same ChatPanel
 * + DebugTracePanel used everywhere else) renders into `detailTarget`, a DOM
 * node QueueView owns in its right-hand panel, via a React portal. That's a
 * deliberate change from an earlier inline-accordion version: expanding a
 * row in place, in a narrow scrolling list, read as cluttered — there's
 * simply more room on the right, and it keeps the queue itself scannable
 * while a request is open. Each row still owns its own useTriageSession()
 * instance regardless of where its content is rendered; QueueView never
 * reaches into that state directly, it only gets a status string, a
 * "confirm now" signal, and (when selected) a place to portal into.
 */
export function QueueRow({
  patientId,
  patientName,
  medicationName,
  note,
  selected,
  onSelect,
  detailTarget,
  bulkConfirmSignal,
  onStatusChange,
}: {
  patientId: string;
  patientName: string;
  medicationName: string;
  note?: string;
  selected: boolean;
  onSelect: () => void;
  /** Non-null only when this row is the selected one — see QueueView. */
  detailTarget: HTMLElement | null;
  bulkConfirmSignal: number;
  onStatusChange: (status: RowStatus) => void;
}) {
  const { items, isRunning, resolveConfirm, undoDraftNote, startTriage } = useTriageSession();
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    startTriage({ patientId, patientName, medicationName, requestNote: note });
    // Intentionally run-once on mount: this row represents one fixed request,
    // not a form a user resubmits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const status = useMemo(() => deriveStatus(items, isRunning), [items, isRunning]);

  useEffect(() => {
    onStatusChange(status);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const confirmItem = useMemo(() => findConfirmItem(items), [items]);

  // Bulk-confirm is a signal, not a value: QueueView bumps a counter, and
  // every row watches for that counter changing (not its raw value) so a
  // row that's already resolved by the time of a later bulk click doesn't
  // react to a signal meant for requests that arrived after it settled.
  const seenSignal = useRef(bulkConfirmSignal);
  useEffect(() => {
    if (bulkConfirmSignal === seenSignal.current) return;
    seenSignal.current = bulkConfirmSignal;
    if (confirmItem && confirmItem.status === "pending" && confirmItem.riskLevel === "routine") {
      resolveConfirm(confirmItem.id, "confirm");
    }
  }, [bulkConfirmSignal, confirmItem, resolveConfirm]);

  const toolItems = useMemo(
    () => items.filter((i): i is Extract<ChatItem, { kind: "tool" }> => i.kind === "tool"),
    [items]
  );

  const meta = STATUS_META[status];

  return (
    <>
      <button
        type="button"
        onClick={onSelect}
        className={`flex w-full items-center justify-between gap-3 rounded-photon border px-4 py-3 text-left transition-colors ${
          selected ? "border-navy/30 bg-navy/[0.04]" : "border-border bg-surface hover:bg-surface-muted"
        }`}
      >
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{patientName}</p>
          <p className="truncate text-xs text-foreground/50">{medicationName}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 text-[0.6875rem] font-semibold uppercase ${meta.className}`}
          style={{ letterSpacing: "0.04em" }}
        >
          {meta.label}
        </span>
      </button>

      {detailTarget &&
        createPortal(
          <>
            <div className="flex h-[24rem] flex-col overflow-hidden rounded-photon border border-border bg-surface-muted">
              <ChatPanel items={items} onResolve={resolveConfirm} onUndo={undoDraftNote} className="min-h-0" />
            </div>
            <DebugTracePanel items={toolItems} />
          </>,
          detailTarget
        )}
    </>
  );
}
