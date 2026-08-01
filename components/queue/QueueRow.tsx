"use client";

import { useEffect, useMemo, useRef } from "react";
import { motion } from "motion/react";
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
 * a time, it processes a batch), reports its own status up to QueueView for
 * the bulk-confirm count, and expands in place to the same ChatPanel +
 * DebugTracePanel used everywhere else in this app — not a separate,
 * simplified detail view. Each row owns its own useTriageSession() instance;
 * that's the actual state, QueueView never reaches into it directly, it only
 * gets a status string and a "confirm now" signal.
 */
export function QueueRow({
  patientId,
  patientName,
  medicationName,
  note,
  expanded,
  onToggle,
  bulkConfirmSignal,
  onStatusChange,
}: {
  patientId: string;
  patientName: string;
  medicationName: string;
  note?: string;
  expanded: boolean;
  onToggle: () => void;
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
    <div className="overflow-hidden rounded-photon border border-border bg-surface">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-muted"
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

      {expanded && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          transition={{ type: "spring", bounce: 0, duration: 0.3 }}
          className="flex flex-col gap-3 border-t border-border bg-surface-muted p-3"
        >
          <div className="flex h-[26rem] flex-col overflow-hidden rounded-photon border border-border bg-surface-muted">
            <ChatPanel items={items} onResolve={resolveConfirm} onUndo={undoDraftNote} className="min-h-0" />
          </div>
          <DebugTracePanel items={toolItems} />
        </motion.div>
      )}
    </div>
  );
}
