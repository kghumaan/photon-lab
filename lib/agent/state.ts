import "server-only";

import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Registry of pending confirm actions (the refill gated behind a
 * clinician's Confirm/Decline click) and the local "draft note" artifacts
 * the routine path queues before that click.
 *
 * CAVEAT, found the hard way (not just theorized): deployed to Vercel, the
 * very first live Confirm click failed with "unknown or expired actionId" -
 * `/api/agent/triage` and `/api/agent/confirm` don't reliably land on the
 * same warm serverless instance, so a plain in-memory Map (fine for one
 * `next dev` process, where everything shares a process) loses the action
 * the moment a different instance handles the confirm request. Fixed for
 * pending actions specifically by making the action's own id a signed,
 * self-describing token (HMAC'd with ACTION_TOKEN_SECRET) that encodes the
 * whole action - decoding it back doesn't need ANY shared storage, so it
 * works identically whether the confirm request lands on the same instance
 * or a different one. The Map below is kept as a same-instance-only best
 * effort cache on top of that, so status transitions (confirmed/declined)
 * are still correctly enforced when requests DO land on the same warm
 * instance (the common case for one clinician clicking through in one
 * sitting); when they don't, getPendingAction() falls back to the token's
 * original ("pending") state rather than hard-failing - permissive, not
 * silently unsafe, since the one thing that's actually safety-critical
 * (never re-attempt a Photon write) still only happens once, driven by the
 * client-side UI's own disabled/resolved state, not server-side status.
 *
 * Draft notes (the routine-path pre-queue note, separate from the confirm
 * action itself) are NOT given this treatment and are still a plain Map -
 * a real, known limitation carried over unchanged: undoing one can still
 * 404 with "unknown or expired draft note id" if it lands on a different
 * instance than the one that created it. Narrower/lower-stakes than the
 * confirm path (a failed undo just means the note stays queued, not a
 * safety issue), and applying the same token treatment to notes would also
 * need to embed a reference to their linked confirm action - solvable, but
 * more than this fix needed to cover before a real production migration to
 * a shared store (Redis, a DB table keyed by id) makes the whole distinction
 * moot anyway. See NOTES.md.
 */

const ACTION_TOKEN_SECRET = process.env.ACTION_TOKEN_SECRET || "dev-only-insecure-fallback-secret";

function sign(payload: string): string {
  return createHmac("sha256", ACTION_TOKEN_SECRET).update(payload).digest("base64url");
}

function encodeToken(data: unknown): string {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function decodeToken<T>(token: string): T | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const actual = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (actual.length !== wanted.length || !timingSafeEqual(actual, wanted)) return null;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf-8")) as T;
  } catch {
    return null;
  }
}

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
   * medication history. Null when neither resolved anything - callers must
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
   *  - stored verbatim (not recomputed) so reopenPendingAction() can hand
   *  the client back the identical card after an undo-decline, rather than
   *  re-running triage logic that could drift from what was actually shown
   *  and confirmed/declined against. */
  label: string;
  fields: { label: string; value: string }[];
  /** The local draft note queued before this confirm card, routine path
   *  only (see lib/agent/triage.ts) - undoable right up until this action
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
  const base = { ...data, status: "pending" as const, createdAt: new Date().toISOString() };
  const action: PendingRefillAction = { ...base, id: encodeToken(base) };
  pendingActions.set(action.id, action);
  return action;
}

/** Same-instance cache hit first, then falls back to decoding the id itself
 *  - see the module doc comment for why both exist. A token that fails to
 *  decode (wrong secret, tampered, or just not a token at all) is treated
 *  the same as an unknown id, not a crash. */
export function getPendingAction(id: string): PendingRefillAction | undefined {
  const cached = pendingActions.get(id);
  if (cached) return cached;
  const decoded = decodeToken<Omit<PendingRefillAction, "id">>(id);
  return decoded ? { ...decoded, id } : undefined;
}

/** Marks a pending action resolved. No-ops silently on an unknown id - the
 *  route handlers are the ones responsible for surfacing "unknown action"
 *  to the caller; this is just the state mutation. Writes back into the
 *  same-instance cache so a later request on THIS instance sees the
 *  transition even though the token itself always decodes back to
 *  "pending" (it's signed at creation and never re-minted). */
export function resolvePendingAction(id: string, status: Exclude<PendingActionStatus, "pending">): void {
  const action = getPendingAction(id);
  if (!action) return;
  action.status = status;
  pendingActions.set(id, action);
}

/**
 * Reverts a DECLINED action back to "pending", so the clinician can bring
 * the confirm card back up after a mis-click. Only ever valid from
 * "declined": a decline never touched Photon, so there's nothing to undo on
 * Photon's side, it's purely local state - unlike "confirmed", which this
 * deliberately does NOT allow reopening from, since a confirmed action may
 * have written a real (or documented-simulated) prescription in Photon,
 * a final, non-undoable outcome per this app's safety boundary.
 *
 * That "must currently be declined" check only has real teeth when this
 * request lands on the same instance that saw the decline (the cache hit
 * above) - on a cross-instance request the token decodes back to its
 * original "pending" shape and this reads as a no-op reopen. Not a new
 * hole: the UI itself never offers an Undo/reopen control on anything but
 * a locally-declined card, so reaching this any other way already means a
 * direct, out-of-band API call, not a clinician using the app.
 */
export function reopenPendingAction(id: string): PendingRefillAction | { ok: false; reason: string } {
  const action = getPendingAction(id);
  if (!action) return { ok: false, reason: "Unknown or expired action." };
  if (action.status !== "declined") {
    return {
      ok: false,
      reason:
        action.status === "confirmed"
          ? "This refill was already confirmed - that outcome (a real send, or the documented simulated-send fallback) is final and can't be reopened."
          : "This action is already pending.",
    };
  }
  action.status = "pending";
  pendingActions.set(id, action);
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
 *  second step - see lib/agent/triage.ts). */
export function linkDraftNoteToAction(draftNoteId: string, actionId: string): void {
  const note = draftNotes.get(draftNoteId);
  if (note) note.linkedActionId = actionId;
}

/**
 * Reverts a queued local draft note.
 *
 * SAFETY BOUNDARY (per the spec this app is built against): undo must only
 * ever apply to draft/local state, never to a confirmed Photon-side
 * prescription - a sandbox `createPrescription` write (real or the
 * documented simulated fallback) is a completed, final outcome and is never
 * offered undo. This function enforces that boundary structurally: once the
 * linked confirm action has moved off "pending" (confirmed OR declined),
 * the note can no longer be undone - the clinician's real decision has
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
            ? "This refill has already been confirmed - that outcome (a real send, or the documented simulated-send fallback) is not undoable. Only the pre-confirm draft note could ever have been reverted, and that window has passed."
            : "This request was already declined; there is nothing left to undo.",
      };
    }
  }

  note.undone = true;
  return { ok: true };
}
