import "server-only";

import type { PendingRefillAction } from "./state";

/**
 * Best-effort plain-language patient-facing message draft - the "patient
 * echo" nice-to-have polish item. This is a pure string template, not an LLM
 * call: no model/provider is wired into this repo yet, and this feature is
 * explicitly scoped as non-blocking, so a template keeps it dependency-free
 * and impossible to fail in a way that could interrupt the core confirm/send
 * flow (see app/api/agent/confirm/route.ts, which calls this unconditionally
 * after every confirm outcome).
 *
 * Deliberately says nothing about which backend outcome occurred (real send,
 * simulated-send fallback, or no-treatment-id fallback) - that plumbing
 * detail belongs in the clinician-facing `send.reason` field, not in text
 * meant for the patient. This is a DRAFT only: nothing here is ever
 * transmitted to the patient by this app; a clinician reviews and sends it
 * themselves (or edits it first) via whatever patient-messaging channel they
 * actually use.
 */
export function draftPatientMessage(
  action: Pick<PendingRefillAction, "medicationName" | "patientName" | "riskLevel">
): string {
  const firstName = action.patientName.trim().split(/\s+/)[0] || "there";
  const approvalLine =
    action.riskLevel === "review"
      ? "Your clinician reviewed the request personally before approving it."
      : "It's been approved and is on its way to your pharmacy.";

  return (
    `Hi ${firstName}, this is a message from your care team: we've processed your refill request for ` +
    `${action.medicationName}. ${approvalLine} If you have any questions, please reach out to your care team.`
  );
}
