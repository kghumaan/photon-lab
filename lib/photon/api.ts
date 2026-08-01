// See lib/photon/client.ts for why this file isn't "server-only"-guarded.
import { PhotonGraphQLError, photonRequest } from "./client";
import {
  CREATE_PATIENT_MUTATION,
  CREATE_PRESCRIPTION_MUTATION,
  GET_ALLERGIES_QUERY,
  GET_MEDICATION_HISTORY_QUERY,
  GET_ORDER_STATUS_QUERY,
  GET_PATIENT_QUERY,
  GET_PRESCRIPTION_QUERY,
  LIST_PATIENTS_QUERY,
  LOOKUP_ALLERGENS_QUERY,
  PRESCRIPTION_SCREEN_QUERY,
  SEARCH_MEDICATIONS_QUERY,
} from "./queries";
import type {
  Allergen,
  CreatePatientInput,
  CreatePrescriptionInput,
  CreatePrescriptionResult,
  DraftedPrescriptionInput,
  Order,
  Patient,
  PatientMedication,
  PhotonMedication,
  PhotonScopeLimitation,
  Prescription,
  PrescriptionScreenResult,
} from "./types";

/**
 * Typed wrapper functions over lib/photon/queries.ts. Each function returns
 * the shape defined in lib/photon/types.ts (or null for a confirmed-missing
 * single-entity lookup) rather than a raw GraphQL response envelope.
 */

// ---------------------------------------------------------------------------
// Patient
// ---------------------------------------------------------------------------

export async function getPatient(patientId: string): Promise<Patient | null> {
  const data = await photonRequest<{ patient: Patient | null }>("api", GET_PATIENT_QUERY, { id: patientId });
  return data.patient;
}

export async function getMedicationHistory(patientId: string): Promise<PatientMedication[]> {
  const data = await photonRequest<{ patient: { medicationHistory: PatientMedication[] | null } | null }>(
    "api",
    GET_MEDICATION_HISTORY_QUERY,
    { id: patientId }
  );
  return data.patient?.medicationHistory ?? [];
}

export interface PatientAllergySummary {
  allergyStatus: string | null;
  allergies: NonNullable<Patient["allergies"]>;
}

export async function getAllergies(patientId: string): Promise<PatientAllergySummary> {
  const data = await photonRequest<{
    patient: { allergyStatus: string | null; allergies: Patient["allergies"] } | null;
  }>("api", GET_ALLERGIES_QUERY, { id: patientId });
  return {
    allergyStatus: data.patient?.allergyStatus ?? null,
    allergies: data.patient?.allergies ?? [],
  };
}

/** Catalog lookup — resolves a free-text allergen name into id/rxcui so it
 *  can be passed as `{ allergenId }` on createPatient/updatePatient. */
export async function lookupAllergens(name?: string): Promise<Allergen[]> {
  const data = await photonRequest<{ allergens: Allergen[] | null }>("api", LOOKUP_ALLERGENS_QUERY, { name });
  return data.allergens ?? [];
}

export async function createPatient(input: CreatePatientInput): Promise<Patient> {
  const data = await photonRequest<{ createPatient: Patient }>("api", CREATE_PATIENT_MUTATION, {
    ...input,
  } as unknown as Record<string, unknown>);
  return data.createPatient;
}

/** Lists organization patients, optionally filtered by name. Used by
 *  scripts/seed-sandbox.ts to avoid creating duplicate test patients on
 *  repeat runs (Photon has no dedicated "create test patient" mutation —
 *  createPatient against the sandbox IS the seeding mechanism). */
export async function listPatients(filter?: { name?: string }, first = 50): Promise<Patient[]> {
  const data = await photonRequest<{ patients: Patient[] | null }>("api", LIST_PATIENTS_QUERY, {
    filter,
    first,
  });
  return data.patients ?? [];
}

// ---------------------------------------------------------------------------
// Medication catalog
// ---------------------------------------------------------------------------

/** Type guard for the one `rawData` shape searchMedications() knows how to
 *  recover from below: an object with a `medications` array, whatever its
 *  entries turned out to be. */
function hasMedicationsArray(value: unknown): value is { medications: unknown[] } {
  return typeof value === "object" && value !== null && Array.isArray((value as { medications?: unknown }).medications);
}

export async function searchMedications(name?: string): Promise<PhotonMedication[]> {
  try {
    const data = await photonRequest<{ medications: (PhotonMedication | null)[] | null }>(
      "api",
      SEARCH_MEDICATIONS_QUERY,
      { name }
    );
    return (data.medications ?? []).filter((m): m is PhotonMedication => m !== null);
  } catch (error) {
    // CONFIRMED LIVE against the sandbox catalog (not hypothetical): at
    // least one medication in some search result sets comes back with a
    // null `controlled` (a non-null `Boolean!` on Medication, see
    // PhotonMedication in ./types.ts), which per GraphQL's null-propagation
    // rules nulls out just that one `medications[]` entry, not the whole
    // response. graphql-request still throws on the accompanying
    // `errors[]` regardless, which would otherwise discard every legitimate
    // match in the same response just because one entry's catalog data is
    // bad. Recover the still-usable partial list from the error's
    // `rawData` (see PhotonGraphQLError.rawData, built for exactly this)
    // rather than losing the whole search.
    if (error instanceof PhotonGraphQLError && hasMedicationsArray(error.rawData)) {
      return error.rawData.medications.filter((m): m is PhotonMedication => m !== null && typeof m === "object");
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Prescriptions
// ---------------------------------------------------------------------------

export async function getPrescription(prescriptionId: string): Promise<Prescription | null> {
  const data = await photonRequest<{ prescription: Prescription | null }>("api", GET_PRESCRIPTION_QUERY, {
    id: prescriptionId,
  });
  return data.prescription;
}

/**
 * Raised by createPrescription() when the write was rejected for what looks
 * like a scope/permission reason. This is the EXPECTED outcome when calling
 * with this app's M2M client-credentials token, per the research finding
 * (confirmed live: the sandbox token's granted scopes are read:patient,
 * write:patient, read:prescription, read:order, write:order, write:invite,
 * read:invite, read:organization — no write:prescription). Calling code
 * should catch this specifically and surface "prescribing requires a
 * provider to sign in", not treat it as a generic failure.
 */
export class PhotonPermissionDeniedError extends PhotonGraphQLError {
  readonly limitation: PhotonScopeLimitation;

  constructor(cause: PhotonGraphQLError) {
    super(cause.message, cause.domain, cause.graphQLErrors, { cause, statusCode: cause.statusCode });
    this.name = "PhotonPermissionDeniedError";
    this.limitation = {
      reason: "m2m-token-cannot-write-prescriptions",
      message:
        "createPrescription was rejected, most likely because this app authenticated with an M2M " +
        "client-credentials token, which does not carry write:prescription scope. Only a provider-" +
        "authenticated User Access Token (a real clinician login, not this app's machine credentials) " +
        "can create prescriptions in Photon. This is expected in the current M2M sandbox setup, not a bug " +
        "in this client — see the CreatePrescriptionInput/createPrescription docs in lib/photon/types.ts " +
        "and lib/photon/api.ts.",
    };
  }
}

/**
 * Writes a prescription in Photon.
 *
 * GOTCHA (confirmed live, not just doc-sourced): this app authenticates
 * with an OAuth2 client-credentials (M2M) token. That token's granted scope
 * list does not include write:prescription, so this call is expected to be
 * rejected in the current setup — prescribing requires a real provider to
 * be signed in via Photon's user-auth flow, which this codebase does not
 * implement (out of scope for the MVP triage agent, which should draft and
 * recommend, then hand off to a clinician to actually sign/send). This
 * function is still fully wired up against the live, introspection-
 * confirmed `createPrescription(treatmentId: ID, ...)` mutation shape so
 * the real integration path is documented in code, not just prose.
 *
 * On a permission-shaped failure this throws PhotonPermissionDeniedError
 * (a subclass of PhotonGraphQLError) so callers can distinguish "expected,
 * needs a provider token" from a real bug — e.g.:
 *
 *   try {
 *     await createPrescription(input);
 *   } catch (err) {
 *     if (err instanceof PhotonPermissionDeniedError) {
 *       // expected: surface "a clinician needs to sign this" in the UI
 *     } else {
 *       throw err; // a real bug — bad treatmentId, network error, etc.
 *     }
 *   }
 */
export async function createPrescription(input: CreatePrescriptionInput): Promise<CreatePrescriptionResult> {
  try {
    const data = await photonRequest<{ createPrescription: CreatePrescriptionResult }>(
      "api",
      CREATE_PRESCRIPTION_MUTATION,
      { ...input } as unknown as Record<string, unknown>
    );
    return data.createPrescription;
  } catch (error) {
    if (error instanceof PhotonGraphQLError && error.isPermissionDenied) {
      throw new PhotonPermissionDeniedError(error);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

export async function getOrderStatus(orderId: string): Promise<Order | null> {
  const data = await photonRequest<{ order: Order | null }>("api", GET_ORDER_STATUS_QUERY, { id: orderId });
  return data.order;
}

// ---------------------------------------------------------------------------
// Interaction / allergy screening
// ---------------------------------------------------------------------------

export interface PrescriptionScreenInput {
  patientId: string;
  draftedPrescriptions: DraftedPrescriptionInput[];
}

/**
 * Runs Photon's drug-drug and drug-allergy interaction screen. Domain:
 * clinical (see PRESCRIPTION_SCREEN_QUERY), confirmed not to exist on the
 * `api` domain.
 *
 * UPDATE, confirmed live during this app's final assembly pass (superseding
 * the claim this comment used to make): calling this with the current M2M
 * client is NOT confirmed safe/working the way `api`-domain reads are. The
 * `clinical` domain uses a different auth transport entirely (see
 * buildAuthHeaders() in ./client.ts) and, even once that transport mismatch
 * is corrected, this M2M client's token is still rejected there. Whether
 * that is a remaining transport detail or a genuine missing-scope gap (the
 * same shape of limitation already confirmed for write:prescription; see
 * PhotonPermissionDeniedError below) is not resolved. Callers must treat a
 * failure here as expected, not a bug: lib/agent/triage.ts already does,
 * folding a failed/unavailable screen into "needs clinician review" rather
 * than skipping the check silently.
 */
export async function screenPrescription(input: PrescriptionScreenInput): Promise<PrescriptionScreenResult> {
  const data = await photonRequest<{ prescriptionScreen: PrescriptionScreenResult }>(
    "clinical",
    PRESCRIPTION_SCREEN_QUERY,
    { patientId: input.patientId, draftedPrescriptions: input.draftedPrescriptions }
  );
  return data.prescriptionScreen;
}
