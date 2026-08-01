/**
 * A small, explicitly-local drug-drug interaction fallback — used ONLY when
 * Photon's real interaction screen (screenPrescription, the clinical-domain
 * `PrescriptionScreen` query) couldn't run. See NOTES.md for the real, live
 * finding this exists to work around: this app's credentials currently get a
 * 401 on every clinical-domain call, so without this fallback, every single
 * refill request routes to review — including well-matched, non-controlled
 * ones — because "the screen couldn't run" and "the screen found a problem"
 * were being treated identically.
 *
 * This is NOT a substitute for a real clinical interaction database. It's a
 * documented, honest stand-in covering a handful of well-known, high-severity
 * combinations, so the demo has a real (if narrow) path to "routine" when
 * Photon's own check is unavailable. Every caller must label results as
 * coming from this fallback, never as Photon's real screen — see how
 * lib/agent/triage.ts surfaces this in both the technical trace and the
 * clinician-facing reason text.
 */

export interface LocalInteractionResult {
  flagged: boolean;
  /** Which other on-file medication triggered the flag, if any. */
  conflictingMedication?: string;
  description?: string;
}

interface InteractionRule {
  a: RegExp;
  b: RegExp;
  description: string;
}

const KNOWN_INTERACTION_RULES: InteractionRule[] = [
  {
    a: /alprazolam|clonazepam|diazepam|lorazepam|benzodiazepine|xanax|klonopin|valium|ativan/i,
    b: /oxycodone|hydrocodone|morphine|fentanyl|codeine|tramadol|opioid/i,
    description:
      "Benzodiazepine + opioid combination carries a serious sedation / respiratory-depression risk (FDA boxed warning).",
  },
  {
    a: /phenelzine|tranylcypromine|isocarboxazid|maoi/i,
    b: /sertraline|fluoxetine|escitalopram|paroxetine|citalopram|ssri/i,
    description: "MAOI + SSRI combination risks serotonin syndrome.",
  },
  {
    a: /amphetamine|dextroamphetamine|methylphenidate|adderall|vyvanse|ritalin|stimulant/i,
    b: /phenelzine|tranylcypromine|isocarboxazid|maoi/i,
    description: "Stimulant + MAOI combination risks hypertensive crisis.",
  },
];

function pairMatches(rule: InteractionRule, x: string, y: string): boolean {
  return (rule.a.test(x) && rule.b.test(y)) || (rule.a.test(y) && rule.b.test(x));
}

/**
 * Checks the requested medication against every OTHER active medication on
 * the patient's record (not the one being refilled — that would just match
 * itself). Pure, synchronous, no network calls: this is the point, it has to
 * work when Photon's real check doesn't.
 */
export function checkKnownInteractions(
  requestedMedicationName: string,
  otherActiveMedicationNames: string[]
): LocalInteractionResult {
  for (const other of otherActiveMedicationNames) {
    for (const rule of KNOWN_INTERACTION_RULES) {
      if (pairMatches(rule, requestedMedicationName, other)) {
        return {
          flagged: true,
          conflictingMedication: other,
          description: `${rule.description} (checked locally against "${other}", already on file.)`,
        };
      }
    }
  }
  return { flagged: false };
}
