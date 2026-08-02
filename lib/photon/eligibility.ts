/**
 * Pure refill-eligibility and controlled-substance logic. NO API calls live
 * here - everything is a plain function over already-fetched data (see
 * lib/photon/api.ts for the calls that produce that data), so this module
 * can be unit tested without a network or Photon credentials.
 *
 * This is the safety-critical gate for the triage agent: it decides whether
 * a refill request can be auto-approved or must go to a clinician. Every
 * function here is written to fail closed - any missing, unparseable, or
 * unverifiable input routes to "needs review" rather than silently
 * approving.
 */

import type { ControlledSubstanceSchedule } from "./types";

// ---------------------------------------------------------------------------
// Refill eligibility (days-supply elapsed)
// ---------------------------------------------------------------------------

/** Approve once at least this fraction of the current fill's days-supply
 *  has elapsed. 0.8 is a common pharmacy-industry default ("80% rule") for
 *  early-refill rejection; there is no Photon-documented value for this, so
 *  it's a straightforward MVP policy constant, not something Photon
 *  returns. */
export const REFILL_ELIGIBLE_ELAPSED_THRESHOLD = 0.8;

export interface RefillEligibilityInput {
  /** ISO date/datetime string of the most recent fill, or null if unknown. */
  lastFillDate: string | null;
  /** Days-supply of the current/most recent fill, or null if unknown. */
  daysSupply: number | null;
  /** Refills remaining on the active prescription, or null if unknown. */
  refillsRemaining: number | null;
  /** Injectable "now" for deterministic tests; defaults to `new Date()`. */
  asOf?: Date;
}

export type RefillEligibilityStatus = "eligible" | "not_eligible" | "needs_review";

export interface RefillEligibilityDecision {
  status: RefillEligibilityStatus;
  /** Fraction (0-1+) of days-supply elapsed since the last fill, when
   *  computable; undefined when the status is "needs_review" due to missing
   *  data and no ratio could be computed at all. */
  percentDaysSupplyElapsed?: number;
  refillsRemaining: number | null;
  reason: string;
}

export function evaluateRefillEligibility(input: RefillEligibilityInput): RefillEligibilityDecision {
  const asOf = input.asOf ?? new Date();

  if (input.refillsRemaining === null || input.refillsRemaining === undefined) {
    return {
      status: "needs_review",
      refillsRemaining: null,
      reason: "Refills-remaining count is unknown; cannot safely auto-approve without it.",
    };
  }

  if (input.refillsRemaining <= 0) {
    return {
      status: "not_eligible",
      refillsRemaining: input.refillsRemaining,
      reason: "No refills remaining on the current prescription; a new prescription is required.",
    };
  }

  if (input.daysSupply === null || input.daysSupply === undefined || input.daysSupply <= 0) {
    return {
      status: "needs_review",
      refillsRemaining: input.refillsRemaining,
      reason: "Days-supply is unknown or invalid; cannot compute how much of the current fill has elapsed.",
    };
  }

  if (!input.lastFillDate) {
    return {
      status: "needs_review",
      refillsRemaining: input.refillsRemaining,
      reason: "Last-fill date is unknown; cannot compute how much of the current fill has elapsed.",
    };
  }

  const lastFill = new Date(input.lastFillDate);
  if (Number.isNaN(lastFill.getTime())) {
    return {
      status: "needs_review",
      refillsRemaining: input.refillsRemaining,
      reason: `Last-fill date "${input.lastFillDate}" could not be parsed.`,
    };
  }

  const msElapsed = asOf.getTime() - lastFill.getTime();
  if (msElapsed < 0) {
    return {
      status: "needs_review",
      refillsRemaining: input.refillsRemaining,
      reason: "Last-fill date is in the future relative to now; the underlying data looks wrong.",
    };
  }

  const daysElapsed = msElapsed / (1000 * 60 * 60 * 24);
  const percentDaysSupplyElapsed = daysElapsed / input.daysSupply;
  const percentLabel = `${Math.round(percentDaysSupplyElapsed * 100)}%`;

  if (percentDaysSupplyElapsed >= REFILL_ELIGIBLE_ELAPSED_THRESHOLD) {
    return {
      status: "eligible",
      percentDaysSupplyElapsed,
      refillsRemaining: input.refillsRemaining,
      reason: `${percentLabel} of the ${input.daysSupply}-day supply has elapsed (>= ${
        REFILL_ELIGIBLE_ELAPSED_THRESHOLD * 100
      }% threshold) and ${input.refillsRemaining} refill(s) remain.`,
    };
  }

  return {
    status: "not_eligible",
    percentDaysSupplyElapsed,
    refillsRemaining: input.refillsRemaining,
    reason: `Only ${percentLabel} of the ${input.daysSupply}-day supply has elapsed (below the ${
      REFILL_ELIGIBLE_ELAPSED_THRESHOLD * 100
    }% threshold) - likely too early to refill.`,
  };
}

// ---------------------------------------------------------------------------
// Controlled-substance check
// ---------------------------------------------------------------------------

export interface ControlledSubstanceCheckInput {
  /** Photon's Medication.controlled field, when a catalog lookup succeeded. */
  controlledFlag?: boolean | null;
  /** Photon's Medication.schedule field, when a catalog lookup succeeded. */
  schedule?: ControlledSubstanceSchedule | null;
  /** Free-text medication name, used only when controlledFlag is unavailable. */
  medicationName?: string | null;
}

export type ControlledSubstanceSource = "api" | "name-fallback" | "unknown-defaults-to-controlled";

export interface ControlledSubstanceResult {
  isControlled: boolean;
  schedule: ControlledSubstanceSchedule | null;
  source: ControlledSubstanceSource;
  reason: string;
}

/**
 * Small, deliberately non-exhaustive lookup table of common controlled
 * substance names/brands, used ONLY as a fallback when Photon's catalog
 * doesn't give us `controlled`/`schedule` for a medication (e.g. a
 * medication referenced only by free-text name, not yet matched to a
 * Photon treatment id). Photon's `Medication.controlled`/`Medication.schedule`
 * fields (confirmed live via introspection - see PhotonMedication in
 * ./types.ts) should always be preferred when available; this table exists
 * purely so the safety gate has *something* to check against when they
 * aren't.
 *
 * TODO: this list is illustrative, not comprehensive or legally
 * authoritative. A real deployment should replace/augment this with a
 * proper DEA schedule dataset (e.g. keyed by RxCUI/NDC) rather than
 * name-matching, which is fragile (misses generics/brands not listed here,
 * can false-positive on substrings). Given this gates prescribing safety,
 * false positives (routing a non-controlled med to review) are the safe
 * failure mode; false negatives are not.
 */
const KNOWN_CONTROLLED_SUBSTANCE_TERMS: ReadonlyArray<{
  pattern: RegExp;
  schedule: ControlledSubstanceSchedule;
  label: string;
}> = [
  // Schedule II
  { pattern: /\boxycodone\b/i, schedule: "II", label: "oxycodone" },
  { pattern: /\boxycontin\b/i, schedule: "II", label: "OxyContin" },
  { pattern: /\bhydrocodone\b/i, schedule: "II", label: "hydrocodone" },
  { pattern: /\bvicodin\b/i, schedule: "II", label: "Vicodin" },
  { pattern: /\bpercocet\b/i, schedule: "II", label: "Percocet" },
  { pattern: /\bfentanyl\b/i, schedule: "II", label: "fentanyl" },
  { pattern: /\bmorphine\b/i, schedule: "II", label: "morphine" },
  { pattern: /\bmethadone\b/i, schedule: "II", label: "methadone" },
  { pattern: /\bmethylphenidate\b/i, schedule: "II", label: "methylphenidate" },
  { pattern: /\britalin\b/i, schedule: "II", label: "Ritalin" },
  { pattern: /\bconcerta\b/i, schedule: "II", label: "Concerta" },
  { pattern: /\bamphetamine\b/i, schedule: "II", label: "amphetamine" },
  { pattern: /\badderall\b/i, schedule: "II", label: "Adderall" },
  { pattern: /\bdexedrine\b/i, schedule: "II", label: "Dexedrine" },
  { pattern: /\bvyvanse\b/i, schedule: "II", label: "Vyvanse (lisdexamfetamine)" },
  // Schedule III
  { pattern: /\bketamine\b/i, schedule: "III", label: "ketamine" },
  { pattern: /\btestosterone\b/i, schedule: "III", label: "testosterone" },
  { pattern: /\bbuprenorphine\b/i, schedule: "III", label: "buprenorphine" },
  { pattern: /\bsuboxone\b/i, schedule: "III", label: "Suboxone" },
  // Schedule IV
  { pattern: /\balprazolam\b/i, schedule: "IV", label: "alprazolam" },
  { pattern: /\bxanax\b/i, schedule: "IV", label: "Xanax" },
  { pattern: /\bdiazepam\b/i, schedule: "IV", label: "diazepam" },
  { pattern: /\bvalium\b/i, schedule: "IV", label: "Valium" },
  { pattern: /\blorazepam\b/i, schedule: "IV", label: "lorazepam" },
  { pattern: /\bativan\b/i, schedule: "IV", label: "Ativan" },
  { pattern: /\bclonazepam\b/i, schedule: "IV", label: "clonazepam" },
  { pattern: /\bklonopin\b/i, schedule: "IV", label: "Klonopin" },
  { pattern: /\btemazepam\b/i, schedule: "IV", label: "temazepam" },
  { pattern: /\btramadol\b/i, schedule: "IV", label: "tramadol" },
  { pattern: /\bzolpidem\b/i, schedule: "IV", label: "zolpidem" },
  { pattern: /\bambien\b/i, schedule: "IV", label: "Ambien" },
  { pattern: /\bphentermine\b/i, schedule: "IV", label: "phentermine" },
  // Schedule V
  { pattern: /\blyrica\b/i, schedule: "V", label: "Lyrica (pregabalin)" },
  { pattern: /\bpregabalin\b/i, schedule: "V", label: "pregabalin" },
  { pattern: /\bcodeine\b/i, schedule: "V", label: "codeine (low-dose combination)" },
];

/**
 * Conservative controlled-substance check. Preference order:
 *   1. Photon's own `controlled`/`schedule` catalog fields, when present.
 *   2. The hardcoded name-fallback table above, when only a name is given.
 *   3. Otherwise: DEFAULT TO CONTROLLED. This is a safety-critical gate -
 *      an unrecognized or unverifiable medication must never silently
 *      auto-approve; it should route to clinician review, the same as a
 *      confirmed controlled substance would.
 */
export function evaluateControlledSubstance(input: ControlledSubstanceCheckInput): ControlledSubstanceResult {
  if (typeof input.controlledFlag === "boolean") {
    return {
      isControlled: input.controlledFlag,
      schedule: input.schedule ?? null,
      source: "api",
      reason: input.controlledFlag
        ? `Photon's medication catalog marks this as controlled${
            input.schedule ? ` (Schedule ${input.schedule})` : " (schedule not specified)"
          }.`
        : "Photon's medication catalog marks this as not controlled.",
    };
  }

  const name = input.medicationName?.trim();
  if (name) {
    const match = KNOWN_CONTROLLED_SUBSTANCE_TERMS.find((entry) => entry.pattern.test(name));
    if (match) {
      return {
        isControlled: true,
        schedule: match.schedule,
        source: "name-fallback",
        reason: `Photon catalog data was unavailable; medication name "${name}" matched the hardcoded controlled-substance fallback list (${match.label}, Schedule ${match.schedule}).`,
      };
    }
  }

  return {
    isControlled: true,
    schedule: null,
    source: "unknown-defaults-to-controlled",
    reason: name
      ? `Could not confirm controlled-substance status for "${name}" from Photon's catalog or the fallback list. Defaulting to "controlled" (needs clinician review) per the conservative safety policy - never auto-approve an unverified medication.`
      : 'No medication catalog data or name was available to check. Defaulting to "controlled" (needs clinician review) per the conservative safety policy.',
  };
}

// ---------------------------------------------------------------------------
// Combined triage decision
// ---------------------------------------------------------------------------

export interface RefillTriageInput extends RefillEligibilityInput {
  controlledSubstance: ControlledSubstanceCheckInput;
}

export type RefillRecommendation = "auto_approvable" | "needs_clinician_review";

export interface RefillTriageResult {
  eligibility: RefillEligibilityDecision;
  controlledSubstance: ControlledSubstanceResult;
  /**
   * Controlled substances always route to clinician review regardless of
   * days-supply eligibility - this mirrors standard pharmacy practice and
   * also reflects that Photon prescribing ultimately requires a provider's
   * sign-off anyway (see createPrescription in lib/photon/api.ts).
   */
  recommendation: RefillRecommendation;
  reasons: string[];
}

export function triageRefillRequest(input: RefillTriageInput): RefillTriageResult {
  const eligibility = evaluateRefillEligibility(input);
  const controlledSubstance = evaluateControlledSubstance(input.controlledSubstance);

  const needsReview = controlledSubstance.isControlled || eligibility.status !== "eligible";

  return {
    eligibility,
    controlledSubstance,
    recommendation: needsReview ? "needs_clinician_review" : "auto_approvable",
    reasons: [eligibility.reason, controlledSubstance.reason],
  };
}
