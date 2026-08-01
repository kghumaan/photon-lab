import "server-only";

import { randomUUID } from "node:crypto";

import { getAllergies, getMedicationHistory, getPatient, screenPrescription, searchMedications } from "@/lib/photon/api";
import { PhotonGraphQLError } from "@/lib/photon/client";
import {
  triageRefillRequest,
  type ControlledSubstanceCheckInput,
  type RefillTriageInput,
} from "@/lib/photon/eligibility";
import type {
  PatientAllergy,
  PatientMedication,
  PhotonMedication,
  Prescription,
  PrescriptionScreeningAlert,
} from "@/lib/photon/types";
import type { AgentStreamEvent } from "@/lib/chat/types";
import { createDraftNote, createPendingAction, linkDraftNoteToAction } from "./state";
import { checkKnownInteractions } from "./local-interaction-check";

/** Which real Photon GraphQL endpoint + operation each step hits — hardcoded
 * per step rather than derived, since each step calls exactly one known
 * lib/photon/api.ts function (see that file's photonRequest("api"|"clinical", ...)
 * calls). GraphQL has one endpoint per domain, not a path per operation —
 * the operation name travels in the POST body, not the URL — so this shows
 * the real host plus the operation name, not an invented REST-style path.
 * Shown in the debug trace so "which API, which status code" is never a
 * guess. */
const STEP_API = {
  patient: "api.neutron.health/graphql (GetPatient)",
  catalog: "api.neutron.health/graphql (SearchMedications)",
  history: "api.neutron.health/graphql (GetMedicationHistory)",
  allergies: "api.neutron.health/graphql (GetAllergies)",
  screen: "clinical-api.neutron.health/graphql (PrescriptionScreen)",
} as const;

/** Real HTTP-ish status for the debug trace: the actual code Photon's error
 * response carried, when the failure was a GraphQL-level one (see
 * PhotonGraphQLError.statusCode); undefined if the failure never got that
 * far (e.g. a network error) — the UI falls back to a plain "ERR" then. */
function errorStatusCode(error: unknown): number | undefined {
  return error instanceof PhotonGraphQLError ? error.statusCode : undefined;
}

/**
 * Server-side orchestration for the refill-triage agent loop: given a
 * patient id and a refill request, run every safety check the gating logic
 * (see runTriage below) needs, streaming a ChatItem-shaped AgentStreamEvent
 * for each check as it completes, then end on either an early bail-out
 * (patient not found) or a `confirmation_required` event — this app NEVER
 * auto-sends a prescription; see the Gating logic section below.
 */

export interface TriageRequest {
  patientId: string;
  /** MVP-level context: a medication name is treated as sufficient signal
   *  for the refill request itself — no structured incoming-message parser.
   *  Free-text strength info (e.g. "Lisinopril 20mg") is opportunistically
   *  parsed out for the dose-change check below, but nothing here assumes a
   *  richer message format exists. */
  medicationName: string;
  /** Optional free-text note carried through onto the confirm card and into
   *  the pending action's `notes`, for clinician context only. */
  requestNote?: string;
}

export interface TriageOutcome {
  actionId: string;
  riskLevel: "routine" | "review";
  /** Present only on the routine path — see the Gating logic section. */
  draftNoteId?: string;
}

// ---------------------------------------------------------------------------
// Matching helpers
//
// APPROXIMATION, flagged honestly: Photon's catalog/history are matched
// against free-text medication names by substring/first-token comparison,
// not by RxCUI/NDC. This is a would-need-real-clinical-data-source-in-
// production gap — a real deployment should resolve the incoming refill
// request to a specific RxCUI/NDC (or a specific existing Prescription id)
// up front, rather than fuzzy-matching a name. Substring matching is the
// deliberately-safe failure mode here: it can miss a real match (routing to
// "needs_review" via evaluateRefillEligibility's fail-closed refillsRemaining
// check) far more easily than it can false-positive-match two different
// drugs, so the failure direction is the conservative one.
// ---------------------------------------------------------------------------

function pickCatalogMatch(name: string, candidates: PhotonMedication[]): PhotonMedication | null {
  if (candidates.length === 0) return null;
  const lower = name.toLowerCase().trim();
  const exact = candidates.find(
    (m) => m.name.toLowerCase() === lower || m.genericName?.toLowerCase() === lower || m.brandName?.toLowerCase() === lower
  );
  return exact ?? candidates[0];
}

function pickHistoryMatch(name: string, history: PatientMedication[]): PatientMedication | null {
  const firstToken = name.toLowerCase().trim().split(/\s+/)[0];
  if (!firstToken) return null;
  return (
    history.find((entry) => {
      const med = entry.medication;
      if (!med) return false;
      const names = [med.name, med.genericName, med.brandName].filter((s): s is string => Boolean(s));
      return names.some((n) => n.toLowerCase().includes(firstToken));
    }) ?? null
  );
}

function findAllergyConflict(
  medication: PhotonMedication | null,
  allergies: PatientAllergy[]
): PatientAllergy | null {
  if (!medication) return null;
  const medTokens = [medication.name, medication.genericName, medication.brandName]
    .filter((s): s is string => Boolean(s))
    .map((s) => s.toLowerCase());
  return (
    allergies.find((allergy) => {
      const allergen = allergy.allergen.name.toLowerCase();
      return medTokens.some((t) => t.includes(allergen) || allergen.includes(t));
    }) ?? null
  );
}

const STRENGTH_PATTERN = /(\d+(?:\.\d+)?)\s*(mg|mcg|g|ml|units?)\b/i;

function parseStrength(text: string | null | undefined): { value: number; unit: string } | null {
  if (!text) return null;
  const match = text.match(STRENGTH_PATTERN);
  if (!match) return null;
  return { value: Number.parseFloat(match[1]), unit: match[2].toLowerCase() };
}

type DoseAssessment =
  | { status: "no_change"; reason: string }
  | { status: "change_detected"; reason: string }
  | { status: "unknown"; reason: string };

/**
 * APPROXIMATION, flagged honestly: dose-change detection here is regex
 * strength-parsing over free text ("20mg" style tokens) compared against
 * whatever strength Photon's catalog/history happens to expose as a string.
 * There is no structured "requested dose" field in this MVP's request shape
 * (per the brief, a medication name is enough context) and no normalized
 * strength/unit model to compare against (e.g. mismatched but equivalent
 * units, or a med named without an embedded strength at all). A production
 * system needs a real structured dose field on the incoming request and a
 * proper unit-normalized comparison — this is exactly the kind of gap worth
 * a product conversation. Fails closed: any case this can't confidently
 * clear is treated as "unknown", which routes to clinician review the same
 * as a confirmed change (see runTriage's gating).
 */
function assessDoseChange(requestedName: string, onFileMedication: PhotonMedication | null): DoseAssessment {
  const requested = parseStrength(requestedName);
  if (!requested) {
    return {
      status: "unknown",
      reason: "The refill request text didn't include a parseable strength, so a dose-change comparison could not be run.",
    };
  }
  const onFile = parseStrength(onFileMedication?.strength) ?? parseStrength(onFileMedication?.name);
  if (!onFile) {
    return {
      status: "unknown",
      reason: `Requested dose "${requested.value}${requested.unit}" is parseable, but no comparable strength is on file to check it against.`,
    };
  }
  if (requested.unit !== onFile.unit || requested.value !== onFile.value) {
    return {
      status: "change_detected",
      reason: `Requested "${requested.value}${requested.unit}" differs from the ${onFile.value}${onFile.unit} on file — this looks like a dose change, not a plain refill.`,
    };
  }
  return { status: "no_change", reason: `Requested dose matches the ${onFile.value}${onFile.unit} on file.` };
}

function mostRecentFillDate(prescription: Prescription | null | undefined): string | null {
  if (!prescription) return null;
  const filled = (prescription.fills ?? [])
    .map((f) => f.filledAt)
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(-1);
  return filled ?? prescription.effectiveDate ?? null;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export async function runTriage(
  request: TriageRequest,
  onEvent: (event: AgentStreamEvent) => void
): Promise<TriageOutcome | null> {
  const runId = randomUUID();
  const { patientId, medicationName } = request;

  onEvent({
    type: "message_delta",
    id: `${runId}:intro`,
    textDelta: `Triaging a refill request for "${medicationName}"...`,
  });

  // --- Step 1: patient lookup (fatal if it fails) ---------------------------
  const patientStepId = `${runId}:patient`;
  onEvent({ type: "tool_call", id: patientStepId, label: "Look up patient record", status: "running" });
  let patientName: string;
  try {
    const patient = await getPatient(patientId);
    if (!patient) {
      onEvent({
        type: "tool_call",
        id: patientStepId,
        label: "Look up patient record",
        status: "failed",
        summary: `No patient found for id ${patientId}`,
        api: STEP_API.patient,
        statusCode: 200,
      });
      onEvent({
        type: "message_delta",
        id: `${runId}:fatal`,
        textDelta: `I couldn't find a patient record for id "${patientId}" — nothing was queued. Double-check the id and try again.`,
      });
      onEvent({ type: "done" });
      return null;
    }
    patientName = patient.name.full;
    onEvent({
      type: "tool_call",
      id: patientStepId,
      label: "Look up patient record",
      status: "ok",
      summary: patientName,
      api: STEP_API.patient,
      statusCode: 200,
    });
  } catch (error) {
    onEvent({
      type: "tool_call",
      id: patientStepId,
      label: "Look up patient record",
      status: "failed",
      summary: error instanceof Error ? error.message : "Unexpected error",
      api: STEP_API.patient,
      statusCode: errorStatusCode(error),
    });
    onEvent({
      type: "message_delta",
      id: `${runId}:fatal`,
      textDelta: "I couldn't reach Photon to look up this patient — nothing was queued. Please try again shortly.",
    });
    onEvent({ type: "done" });
    return null;
  }

  // --- Step 2: resolve the medication against Photon's catalog -------------
  const catalogStepId = `${runId}:catalog`;
  onEvent({ type: "tool_call", id: catalogStepId, label: "Match medication in Photon catalog", status: "running" });
  let catalogMatch: PhotonMedication | null = null;
  try {
    const candidates = await searchMedications(medicationName);
    catalogMatch = pickCatalogMatch(medicationName, candidates);
    onEvent({
      type: "tool_call",
      id: catalogStepId,
      label: "Match medication in Photon catalog",
      status: "ok",
      summary: catalogMatch
        ? `${catalogMatch.name}${catalogMatch.controlled ? " (controlled)" : ""}`
        : "No catalog match — treating as unverified",
      api: STEP_API.catalog,
      statusCode: 200,
    });
  } catch (error) {
    onEvent({
      type: "tool_call",
      id: catalogStepId,
      label: "Match medication in Photon catalog",
      status: "failed",
      summary: error instanceof Error ? error.message : "Unexpected error",
      api: STEP_API.catalog,
      statusCode: errorStatusCode(error),
    });
    // Non-fatal: evaluateControlledSubstance's name-fallback / default-to-
    // controlled path (see lib/photon/eligibility.ts) picks up the slack —
    // fails closed rather than stopping the whole triage.
  }

  // --- Step 3: medication history -------------------------------------------
  const historyStepId = `${runId}:history`;
  onEvent({ type: "tool_call", id: historyStepId, label: "Review medication history", status: "running" });
  let historyMatch: PatientMedication | null = null;
  // Hoisted out of the try block (unlike historyMatch's search result, the
  // full list needs to survive to Step 5's local interaction fallback,
  // which checks the requested drug against every OTHER active medication
  // on file, not just the one matching this request).
  let fullMedicationHistory: PatientMedication[] = [];
  try {
    const history = await getMedicationHistory(patientId);
    fullMedicationHistory = history;
    historyMatch = pickHistoryMatch(medicationName, history);
    onEvent({
      type: "tool_call",
      id: historyStepId,
      label: "Review medication history",
      status: "ok",
      summary: historyMatch
        ? `Found prior history for ${historyMatch.medication?.name ?? medicationName}`
        : `No matching history found for "${medicationName}"`,
      api: STEP_API.history,
      statusCode: 200,
    });
  } catch (error) {
    onEvent({
      type: "tool_call",
      id: historyStepId,
      label: "Review medication history",
      status: "failed",
      summary: error instanceof Error ? error.message : "Unexpected error",
      api: STEP_API.history,
      statusCode: errorStatusCode(error),
    });
    // Non-fatal: no history match means the eligibility check below sees
    // null refillsRemaining/daysSupply/lastFillDate and fails closed to
    // "needs_review" on its own — see lib/photon/eligibility.ts.
  }

  // --- Step 4: allergies ------------------------------------------------------
  const allergyStepId = `${runId}:allergies`;
  onEvent({ type: "tool_call", id: allergyStepId, label: "Check allergy history", status: "running" });
  let allergies: PatientAllergy[] = [];
  // NOT fail-open: if this fetch fails, `allergies` stays empty, which on
  // its own would read identically to "no known allergies" — a genuinely
  // dangerous false negative for a safety gate. allergiesCheckFailed keeps
  // that distinction alive so a fetch failure forces review the same as a
  // confirmed conflict would (folded into the gating logic below), instead
  // of silently passing as "clear".
  let allergiesCheckFailed = false;
  try {
    const summary = await getAllergies(patientId);
    allergies = summary.allergies;
    onEvent({
      type: "tool_call",
      id: allergyStepId,
      label: "Check allergy history",
      status: "ok",
      summary: allergies.length ? `${allergies.length} documented allerg${allergies.length === 1 ? "y" : "ies"}` : "No known allergies documented",
      api: STEP_API.allergies,
      statusCode: 200,
    });
  } catch (error) {
    allergiesCheckFailed = true;
    onEvent({
      type: "tool_call",
      id: allergyStepId,
      label: "Check allergy history",
      status: "failed",
      summary: error instanceof Error ? error.message : "Unexpected error",
      api: STEP_API.allergies,
      statusCode: errorStatusCode(error),
    });
  }

  // --- Step 5: interaction / allergy screen (only if we have a treatment id) -
  const resolvedTreatmentId = catalogMatch?.id ?? historyMatch?.medication?.id ?? null;
  const medicationDisplayName = catalogMatch?.name ?? historyMatch?.medication?.name ?? medicationName;

  const rx = historyMatch?.prescription ?? null;
  const dispenseQuantity = rx?.dispenseQuantity ?? 30;
  const dispenseUnit = rx?.dispenseUnit ?? "each";
  const daysSupply = rx?.daysSupply ?? null;
  const refillsAllowed = rx?.refillsAllowed ?? 0;
  const instructions = rx?.instructions ?? `Refill ${medicationDisplayName} as previously prescribed.`;

  const screenStepId = `${runId}:screen`;
  let screenAlerts: PrescriptionScreeningAlert[] = [];
  let screenRan = false;
  if (resolvedTreatmentId) {
    onEvent({ type: "tool_call", id: screenStepId, label: "Run interaction & allergy screen", status: "running" });
    try {
      const result = await screenPrescription({
        patientId,
        draftedPrescriptions: [
          {
            treatment: { id: resolvedTreatmentId },
            dispenseQuantity,
            dispenseUnit,
            daysSupply: daysSupply ?? undefined,
            instructions,
          },
        ],
      });
      screenAlerts = result.alerts;
      screenRan = true;
      onEvent({
        type: "tool_call",
        id: screenStepId,
        label: "Run interaction & allergy screen",
        status: "ok",
        summary: screenAlerts.length ? `${screenAlerts.length} alert(s) flagged` : "No interactions or allergy conflicts flagged",
        api: STEP_API.screen,
        statusCode: 200,
      });
    } catch (error) {
      onEvent({
        type: "tool_call",
        id: screenStepId,
        label: "Run interaction & allergy screen",
        status: "failed",
        summary: error instanceof Error ? error.message : "Unexpected error",
        api: STEP_API.screen,
        statusCode: errorStatusCode(error),
      });
      // Non-fatal: screenRan stays false, which folds into "ambiguous /
      // low-confidence" in the gating logic below rather than silently
      // treating an unscreened refill as clear.
    }
  } else {
    onEvent({
      type: "tool_call",
      id: screenStepId,
      label: "Run interaction & allergy screen",
      status: "ok",
      summary: "Skipped — medication could not be resolved to a Photon treatment id",
    });
  }

  // --- Step 5b: local fallback, only when the real screen didn't run ---------
  // See lib/agent/local-interaction-check.ts's doc comment for why this
  // exists: Photon's clinical-domain screen is currently rejecting this
  // app's credentials on every call (a real, live 401 — see NOTES.md), and
  // without a fallback, that alone forces every request to review. This
  // never claims to BE Photon's screen — it's a separate, clearly-labeled
  // step in both this trace and the debug panel, checking a small table of
  // well-known high-severity combinations against the patient's other
  // active medications on file.
  let localInteractionRan = false;
  let localInteractionFlag: { conflictingMedication?: string; description?: string } | null = null;
  if (!screenRan) {
    const localScreenStepId = `${runId}:local-screen`;
    onEvent({
      type: "tool_call",
      id: localScreenStepId,
      label: "Run local fallback interaction check",
      status: "running",
    });
    const otherActiveMedNames = fullMedicationHistory
      .filter((entry) => entry.active && entry.medication?.name)
      .map((entry) => entry.medication!.name)
      .filter((name) => name.toLowerCase() !== medicationDisplayName.toLowerCase());
    const localResult = checkKnownInteractions(medicationDisplayName, otherActiveMedNames);
    localInteractionRan = true;
    if (localResult.flagged) {
      localInteractionFlag = localResult;
    }
    onEvent({
      type: "tool_call",
      id: localScreenStepId,
      label: "Run local fallback interaction check",
      status: localResult.flagged ? "failed" : "ok",
      summary: localResult.flagged
        ? `Flagged: ${localResult.description}`
        : `Checked against ${otherActiveMedNames.length} other active medication(s) on file — no known-interaction match. This is a small hardcoded table, not a real clinical interaction database — see lib/agent/local-interaction-check.ts.`,
    });
  }

  // --- Step 6: compute eligibility -------------------------------------------
  const eligibilityStepId = `${runId}:eligibility`;
  onEvent({ type: "tool_call", id: eligibilityStepId, label: "Compute refill eligibility", status: "running" });

  const controlledInput: ControlledSubstanceCheckInput = {
    controlledFlag: catalogMatch?.controlled ?? historyMatch?.medication?.controlled ?? null,
    schedule: catalogMatch?.schedule ?? historyMatch?.medication?.schedule ?? null,
    medicationName,
  };
  const eligibilityInput: RefillTriageInput = {
    lastFillDate: mostRecentFillDate(rx),
    daysSupply: rx?.daysSupply ?? null,
    refillsRemaining: rx?.refillsRemaining ?? null,
    controlledSubstance: controlledInput,
  };
  const triageResult = triageRefillRequest(eligibilityInput);
  onEvent({
    type: "tool_call",
    id: eligibilityStepId,
    label: "Compute refill eligibility",
    status: "ok",
    summary: triageResult.eligibility.reason,
  });

  // ---------------------------------------------------------------------------
  // Gating logic — the safety-critical part.
  //
  // Routes to clinician review (riskLevel: "review") when ANY of:
  //   - the medication is a controlled substance
  //   - an allergy conflict is flagged (Photon's screen, or the local
  //     name-substring fallback when the screen couldn't run)
  //   - a known-interaction conflict is flagged by the LOCAL fallback check
  //     (only ever runs when Photon's real screen didn't — see Step 5b)
  //   - the requested refill implies a dose change from history
  //   - eligibility is ambiguous/low-confidence: this covers BOTH
  //     evaluateRefillEligibility's own "needs_review" status (missing/
  //     unparseable data — see lib/photon/eligibility.ts, which already
  //     fails closed) AND "not_eligible" (confidently too early / no
  //     refills left — still not something to wave through) AND the
  //     interaction screen failing to run AND the local fallback ALSO not
  //     running — in practice the fallback always runs when the real
  //     screen doesn't, so this specific branch is a belt-and-suspenders
  //     case, not the common path it used to be.
  //
  // triageRefillRequest()'s own `recommendation` already folds in
  // controlled-substance + eligibility-status; this only needs to OR in the
  // checks it doesn't know about.
  //
  // Everything else still gets a confirm card (riskLevel: "routine") — this
  // agent NEVER auto-sends a prescription. Confirm is the only path to an
  // actual (or simulated) Photon write; see app/api/agent/confirm/route.ts.
  // ---------------------------------------------------------------------------

  const localAllergyMatch = findAllergyConflict(catalogMatch ?? historyMatch?.medication ?? null, allergies);
  const screenAllergyAlert = screenAlerts.find((a) => a.type === "ALLERGEN" || a.severity !== "MINOR");
  const allergyConflict = Boolean(localAllergyMatch) || Boolean(screenAllergyAlert);

  const doseAssessment = assessDoseChange(medicationName, catalogMatch ?? historyMatch?.medication ?? null);
  const doseChangeFlag = doseAssessment.status !== "no_change";

  // Only true if NEITHER the real screen NOR the local fallback produced a
  // result — with the fallback in place (Step 5b), this is now the rare
  // case, not the default one it used to be.
  const screenInconclusive = !screenRan && !localInteractionRan;
  const localInteractionConflict = Boolean(localInteractionFlag);

  const needsReview =
    triageResult.recommendation === "needs_clinician_review" ||
    allergyConflict ||
    localInteractionConflict ||
    doseChangeFlag ||
    screenInconclusive ||
    allergiesCheckFailed;
  const riskLevel: "routine" | "review" = needsReview ? "review" : "routine";

  const reasonParts: string[] = [];
  if (triageResult.controlledSubstance.isControlled) reasonParts.push(triageResult.controlledSubstance.reason);
  if (allergyConflict) {
    reasonParts.push(
      screenAllergyAlert
        ? `Photon's interaction screen flagged: ${screenAllergyAlert.description}`
        : `Possible allergy conflict: patient has a documented allergy to "${localAllergyMatch!.allergen.name}", which overlaps with this medication by name (an approximate check, not a verified cross-reactivity lookup — see lib/agent/triage.ts).`
    );
  }
  if (localInteractionFlag) {
    reasonParts.push(`Local fallback interaction check flagged: ${localInteractionFlag.description}`);
  } else if (localInteractionRan) {
    // The routine, honest-about-its-own-limits case: Photon's real screen
    // was unavailable, our own fallback found nothing, said so explicitly
    // rather than silently reading as "fully screened."
    reasonParts.push(
      "Photon's real interaction/allergy screen was unavailable (see the technical trace), so a local fallback check against a small set of known high-risk drug combinations ran instead and found no conflict. This is not a substitute for Photon's full clinical screen."
    );
  }
  if (doseChangeFlag) reasonParts.push(doseAssessment.reason);
  if (allergiesCheckFailed) {
    reasonParts.push("The allergy list could not be fetched — treating that as unknown rather than assuming none are on file.");
  }
  if (triageResult.eligibility.status !== "eligible") reasonParts.push(triageResult.eligibility.reason);
  if (screenInconclusive) {
    reasonParts.push(
      "Neither Photon's real screen nor the local fallback could produce a result for this request."
    );
  }
  if (reasonParts.length === 0) {
    reasonParts.push(
      "Routine refill: controlled-substance check clear, no allergy or interaction flags, dose matches history, and eligibility criteria are met. Still requires a one-click confirmation before anything is sent — this agent never sends a prescription autonomously."
    );
  }
  const reason = reasonParts.join(" ");

  const fields: { label: string; value: string }[] = [
    { label: "Patient", value: patientName },
    { label: "Medication", value: medicationDisplayName },
    {
      label: "Controlled substance",
      value: triageResult.controlledSubstance.isControlled
        ? `Yes${triageResult.controlledSubstance.schedule ? ` (Schedule ${triageResult.controlledSubstance.schedule})` : ""}`
        : "No",
    },
    {
      label: "Days supply elapsed",
      value:
        triageResult.eligibility.percentDaysSupplyElapsed !== undefined
          ? `${Math.round(triageResult.eligibility.percentDaysSupplyElapsed * 100)}%`
          : "Unknown",
    },
    {
      label: "Refills remaining",
      value: triageResult.eligibility.refillsRemaining !== null ? String(triageResult.eligibility.refillsRemaining) : "Unknown",
    },
    {
      label: "Allergy check",
      value: allergiesCheckFailed ? "Unknown (fetch failed)" : allergyConflict ? "Conflict flagged" : "Clear",
    },
    {
      label: "Interaction screen",
      value: screenRan
        ? screenAlerts.length
          ? `${screenAlerts.length} alert(s) (Photon)`
          : "Clear (Photon)"
        : localInteractionRan
          ? localInteractionFlag
            ? "Conflict flagged (local fallback — Photon's screen was unavailable)"
            : "Clear (local fallback — Photon's screen was unavailable)"
          : "Not run",
    },
  ];
  if (request.requestNote) fields.push({ label: "Patient's note", value: request.requestNote });

  // --- Routine-only: queue a local, undoable draft note before the confirm
  // card — this is the "lightweight, one click" feel the routine path gets;
  // review-risk cases get no such head start, deliberately, so the
  // clinician's first interaction is reading the reason, not clicking
  // through it. This note is PURELY local (see lib/agent/state.ts) — it is
  // never written to Photon and carries zero clinical effect on its own.
  let draftNoteId: string | undefined;
  if (riskLevel === "routine") {
    const note = createDraftNote({ patientId, medicationName: medicationDisplayName });
    draftNoteId = note.id;
    onEvent({
      type: "tool_call",
      id: note.id,
      label: "Queue refill draft note",
      status: "ok",
      summary: "Saved locally, pending your confirmation — not sent to Photon.",
      undoable: true,
    });
  }

  const confirmLabel = `Send ${medicationDisplayName} refill to pharmacy for ${patientName}`;

  const action = createPendingAction({
    patientId,
    patientName,
    medicationName: medicationDisplayName,
    treatmentId: resolvedTreatmentId,
    dispenseQuantity,
    dispenseUnit,
    daysSupply,
    refillsAllowed,
    instructions,
    notes: request.requestNote,
    riskLevel,
    reason,
    label: confirmLabel,
    fields,
    draftNoteId,
  });
  if (draftNoteId) linkDraftNoteToAction(draftNoteId, action.id);

  onEvent({
    type: "confirmation_required",
    id: action.id,
    label: confirmLabel,
    reason,
    riskLevel,
    fields,
  });
  onEvent({ type: "done" });

  return { actionId: action.id, riskLevel, draftNoteId };
}
