import { NextResponse, type NextRequest } from "next/server";

import { getDraftNote, undoDraftNote } from "@/lib/agent/state";

export const runtime = "nodejs";

/**
 * POST /api/agent/undo
 * Body: { id: string }  — the draft note's id (the same id used for its
 * `tool_call` ChatItem, per FriendlyStepLine's `onUndo` contract).
 *
 * Reverts a queued local draft note — the routine-path refill note
 * lib/agent/triage.ts queues before its confirm card. This is the ONLY
 * thing undo ever applies to: a real (or documented-simulated) Photon
 * `createPrescription` send is a final, non-undoable outcome once a
 * clinician has confirmed it — see undoDraftNote() in lib/agent/state.ts,
 * which enforces that boundary by refusing once the linked confirm action
 * has moved off "pending". There is no code path here, or anywhere else in
 * this app, that can retract an already-sent (or already-declined) refill —
 * intentionally, since the sandbox mutation for an actual sent prescription
 * is not something this app could undo even if it wanted to.
 */
export async function POST(request: NextRequest) {
  let body: { id?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const id = body.id?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  if (!getDraftNote(id)) {
    return NextResponse.json({ error: "Unknown or expired draft note id" }, { status: 404 });
  }

  const result = undoDraftNote(id);
  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: 409 });
  }

  return NextResponse.json({ id, undone: true as const });
}
