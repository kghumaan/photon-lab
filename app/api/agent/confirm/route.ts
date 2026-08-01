import { NextResponse, type NextRequest } from "next/server";

import { draftPatientMessage } from "@/lib/agent/patient-message";
import { getPendingAction, reopenPendingAction, resolvePendingAction } from "@/lib/agent/state";
import { createPrescription, PhotonPermissionDeniedError } from "@/lib/photon/api";

export const runtime = "nodejs";

interface ConfirmRequestBody {
  actionId?: string;
  resolution?: "confirm" | "decline" | "reopen";
}

interface SendResult {
  sent: boolean;
  simulated: boolean;
  reason?: string;
  prescriptionId?: string;
  state?: string;
  /** Surfaced to the debug trace so the "send" step shows real technical
   *  detail the same way the triage steps do — see STEP_API in
   *  lib/agent/triage.ts for the pattern this mirrors. */
  statusCode?: number;
}

/**
 * POST /api/agent/confirm
 * Body: { actionId: string, resolution: "confirm" | "decline" }
 *
 * Resolves a pending refill action created by lib/agent/triage.ts. This
 * route (unlike triage's) returns a single JSON response, not SSE — there is
 * no further multi-step agent turn to stream here, just one outcome.
 *
 * On decline: marks the action declined and returns. No Photon call is ever
 * made for a decline.
 *
 * On reopen: undoes a decline, bringing the exact original confirm card back
 * (see PendingRefillAction.label/fields in lib/agent/state.ts — stored
 * verbatim at creation, not recomputed here). Only ever valid from
 * "declined" — see reopenPendingAction's doc comment for why "confirmed"
 * can never be reopened.
 *
 * On confirm: ATTEMPTS the real Photon createPrescription mutation first —
 * worth trying since it demonstrates the real integration path end to end.
 * This app only holds an M2M (client-credentials) token, and Photon's
 * granted scopes for that token are confirmed (see lib/photon/client.ts,
 * lib/photon/api.ts) to exclude write:prescription — only a provider-
 * authenticated user token can create prescriptions. That expected
 * permission failure is caught and reported as a clearly-labeled simulated
 * send (`{ sent: false, simulated: true, reason: ... }`) rather than a
 * silent success or a crash. Any OTHER kind of failure (network, malformed
 * request, a genuine bug) is a real error and is NOT swallowed the same
 * way — it comes back as a 502 with the action left "pending" so it can be
 * retried, instead of being permanently marked resolved on a transient
 * failure.
 */
export async function POST(request: NextRequest) {
  let body: ConfirmRequestBody;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { actionId, resolution } = body;
  if (!actionId || (resolution !== "confirm" && resolution !== "decline" && resolution !== "reopen")) {
    return NextResponse.json(
      { error: 'Missing actionId or resolution ("confirm" | "decline" | "reopen")' },
      { status: 400 }
    );
  }

  if (resolution === "reopen") {
    const result = reopenPendingAction(actionId);
    if ("ok" in result) {
      return NextResponse.json({ error: result.reason }, { status: 409 });
    }
    return NextResponse.json({
      actionId,
      resolution,
      status: "pending" as const,
      label: result.label,
      reason: result.reason,
      riskLevel: result.riskLevel,
      fields: result.fields,
    });
  }

  const action = getPendingAction(actionId);
  if (!action) {
    return NextResponse.json({ error: "Unknown or expired actionId" }, { status: 404 });
  }
  if (action.status !== "pending") {
    return NextResponse.json({ error: `Action already resolved (${action.status})` }, { status: 409 });
  }

  if (resolution === "decline") {
    resolvePendingAction(actionId, "declined");
    return NextResponse.json({ actionId, resolution, status: "declined" as const });
  }

  // resolution === "confirm"
  if (!action.treatmentId) {
    // We never resolved a Photon catalog id for this medication (see
    // lib/agent/triage.ts) — there's nothing to actually write. Surfacing
    // this as a simulated-style response rather than calling
    // createPrescription with a fabricated id.
    resolvePendingAction(actionId, "confirmed");
    const send: SendResult = {
      sent: false,
      simulated: true,
      reason:
        "This medication could not be resolved to a Photon catalog id, so no prescription write was attempted. " +
        "A clinician should create/select the correct treatment in Photon directly.",
    };
    return NextResponse.json({
      actionId,
      resolution,
      status: "confirmed" as const,
      send,
      patientMessageDraft: draftPatientMessage(action),
      patientName: action.patientName,
    });
  }

  try {
    const result = await createPrescription({
      patientId: action.patientId,
      treatmentId: action.treatmentId,
      dispenseQuantity: action.dispenseQuantity,
      dispenseUnit: action.dispenseUnit,
      daysSupply: action.daysSupply ?? undefined,
      refillsAllowed: action.refillsAllowed,
      // Photon's schema tracks fillsAllowed separately from refillsAllowed
      // (see CreatePrescriptionInput in lib/photon/types.ts); this MVP's
      // refill model doesn't distinguish them, so fillsAllowed mirrors
      // refillsAllowed as a reasonable default rather than leaving it unset.
      fillsAllowed: action.refillsAllowed,
      instructions: action.instructions,
      notes: action.notes,
    });
    resolvePendingAction(actionId, "confirmed");
    const send: SendResult = {
      sent: true,
      simulated: false,
      prescriptionId: result.id,
      state: result.state,
      statusCode: 200,
    };
    return NextResponse.json({
      actionId,
      resolution,
      status: "confirmed" as const,
      send,
      patientMessageDraft: draftPatientMessage(action),
      patientName: action.patientName,
    });
  } catch (error) {
    if (error instanceof PhotonPermissionDeniedError) {
      // EXPECTED outcome with this app's M2M credentials — see the doc
      // comment above and PhotonPermissionDeniedError itself
      // (lib/photon/api.ts). This is a final, honest, non-retryable outcome
      // (a provider needs to sign in to actually send), so the action is
      // resolved rather than left pending.
      resolvePendingAction(actionId, "confirmed");
      const send: SendResult = {
        sent: false,
        simulated: true,
        reason:
          "Photon requires a provider-authenticated session to write prescriptions; this sandbox integration uses " +
          "M2M credentials, which are read/screen-only.",
        statusCode: error.statusCode,
      };
      return NextResponse.json({
        actionId,
        resolution,
        status: "confirmed" as const,
        send,
        patientMessageDraft: draftPatientMessage(action),
        patientName: action.patientName,
      });
    }

    // A genuine failure (network, malformed request, a real bug) — do not
    // swallow this as if it were the expected permission gap. Leave the
    // action "pending" so the clinician can retry the confirm instead of
    // it being stuck as permanently (mis-)resolved on a transient error.
    console.error("[agent/confirm] createPrescription failed unexpectedly:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Prescription send failed unexpectedly." },
      { status: 502 }
    );
  }
}
