import "server-only";

import { randomUUID } from "node:crypto";

/**
 * In-memory, module-scoped registry of pending confirm actions (the refill
 * gated behind a clinician's Confirm/Decline click) and the local "draft
 * note" artifacts the routine path queues before that click.
 *
 * CAVEAT — same shape as the token cache in lib/photon/client.ts, and worth
 * repeating here since it's load-bearing for correctness, not just
 * performance: this is a plain Map living in one server process's memory. It
 * is fine for a single `next dev` / `next start` process (all this sandbox
 * MVP needs — triage and confirm/undo requests land on the same process),
 * but it would NOT survive a cold serverless start and is NOT shared across
 * instances. A real multi-instance production deployment needs this moved to
 * a shared store (Redis, a DB table keyed by action id) so a triage request
 * handled by instance A can be confirmed by a later request that lands on
 * instance B. Flagging this as a concrete product/engineering discussion
 * item rather than quietly shipping something that only works by luck in
 * dev.
 */

export type PendingActionStatus = "pending" | "confirmed" | "declined";

export interface PendingRefillAction {
  id: string;
  status: PendingActionStatus;
  patientId: string;
  patientName: string;
  medicationName: string;
  /**
   * Photon catalog id to prescribe against (createPrescription's
   * `treatmentId`), when the requested medication was successfully resolved
   * via searchMedications() or matched against the patient's existing
   * medication history. Null when neither resolved anything — callers must
   * never fabricate one; see app/api/agent/confirm/route.ts for how a null
   * id here is handled (no write is attempted).
   */
  treatmentId: string | null;
  dispenseQuantity: number;
  dispenseUnit: string;
  daysSupply: number | null;
  refillsAllowed: number;
  instructions: string;
  notes?: string;
  riskLevel: "routine" | "review";
  /** Clinician-facing explanation shown on the confirm card. */
  reason: string;
  /** The exact confirm-card label/fields triage.ts computed for this action
   *  — stored verbatim (not recomputed) so reopenPendingAction() can hand
   *  the client back the identical card after an undo-decline, rather than
   *  re-running triage logic that could drift from what was actually shown
   *  and confirmed/declined against. */
  label: string;
  fields: { label: string; value: string }[];
  /** The local draft note queued before this confirm card, routine path
   *  only (see lib/agent/triage.ts) — undoable right up until this action
   *  is confirmed or declined. */
  draftNoteId?: string;
  createdAt: string;
}

export interface DraftNote {
  id: string;
  patientId: string;
  medicationName: string;
  createdAt: string;
  undone: boolean;
  /** The confirm action this note stands in for, if any. */
  linkedActionId?: string;
}

const pendingActions = new Map<string, PendingRefillAction>();
const draftNotes = new Map<string, DraftNote>();

export function createPendingAction(
  data: Omit<PendingRefillAction, "id" | "status" | "createdAt">
): PendingRefillAction {
  const action: PendingRefillAction = {
    ...data,
    id: randomUUID(),
    status: "pending",
    createdAt: new Date().toISOString(),
  };
  pendingActions.set(action.id, action);
  return action;
}

export function getPendingAction(id: string): PendingRefillAction | undefined {
  return pendingActions.get(id);
}

/** Marks a pending action resolved. No-ops silently on an unknown id — the
 *  route handlers are the ones responsible for surfacing "unknown action"
 *  to the caller; this is just the state mutation. */
export function resolvePendingAction(id: string, status: Exclude<PendingActionStatus, "pending">): void {
  const action = pendingActions.get(id);
  if (!action) return;
  action.status = status;
}

/**
 * Reverts a DECLINED action back to "pending", so the clinician can bring
 * the confirm card back up after a mis-click. Only ever valid from
 * "declined": a decline never touched Photon, so there's nothing to undo on
 * Photon's side, it's purely local state — unlike "confirmed", which this
 * deliberately does NOT allow reopening from, since a confirmed action may
 * have written a real (or documented-simulated) prescription in Photon,
 * a final, non-undoable outcome per this app's safety boundary.
 */
export function reopenPendingAction(id: string): PendingRefillAction | { ok: false; reason: string } {
  const action = pendingActions.get(id);
  if (!action) return { ok: false, reason: "Unknown or expired action." };
  if (action.status !== "declined") {
    return {
      ok: false,
      reason:
        action.status === "confirmed"
          ? "This refill was already confirmed — that outcome (a real send, or the documented simulated-send fallback) is final and can't be reopened."
          : "This action is already pending.",
    };
  }
  action.status = "pending";
  return action;
}

export function createDraftNote(data: { patientId: string; medicationName: string }): DraftNote {
  const note: DraftNote = {
    ...data,
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    undone: false,
  };
  draftNotes.set(note.id, note);
  return note;
}

export function getDraftNote(id: string): DraftNote | undefined {
  return draftNotes.get(id);
}

/** Links a draft note to the confirm action it precedes, once that action
 *  has been created (the note is always queued first, so this is a
 *  second step — see lib/agent/triage.ts). */
export function linkDraftNoteToAction(draftNoteId: string, actionId: string): void {
  const note = draftNotes.get(draftNoteId);
  if (note) note.linkedActionId = actionId;
}

/**
 * Reverts a queued local draft note.
 *
 * SAFETY BOUNDARY (per the spec this app is built against): undo must only
 * ever apply to draft/local state, never to a confirmed Photon-side
 * prescription — a sandbox `createPrescription` write (real or the
 * documented simulated fallback) is a completed, final outcome and is never
 * offered undo. This function enforces that boundary structurally: once the
 * linked confirm action has moved off "pending" (confirmed OR declined),
 * the note can no longer be undone — the clinician's real decision has
 * already superseded it.
 */
export function undoDraftNote(id: string): { ok: true } | { ok: false; reason: string } {
  const note = draftNotes.get(id);
  if (!note) return { ok: false, reason: "Unknown or expired draft note." };
  if (note.undone) return { ok: false, reason: "This draft note was already undone." };

  if (note.linkedActionId) {
    const action = pendingActions.get(note.linkedActionId);
    if (action && action.status !== "pending") {
      return {
        ok: false,
        reason:
          action.status === "confirmed"
            ? "This refill has already been confirmed — that outcome (a real send, or the documented simulated-send fallback) is not undoable. Only the pre-confirm draft note could ever have been reverted, and that window has passed."
            : "This request was already declined; there is nothing left to undo.",
      };
    }
  }

  note.undone = true;
  return { ok: true };
}
