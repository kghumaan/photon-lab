/**
 * TypeScript types for the Photon Health Clinical API.
 *
 * PROVENANCE: unlike a typical "reconstructed from docs" client, every type
 * below (field names, nullability, enum values) was checked against a live
 * GraphQL introspection query run against Photon's sandbox during this
 * build, against both `api.neutron.health/graphql` and
 * `clinical-api.neutron.health/graphql`. Fields marked with a TODO are the
 * few that are still genuinely uncertain (e.g. filter input shapes we did
 * not fully explore, or docs-only fields that introspection didn't surface
 * on the type we expected). Everything else here matches the live schema at
 * build time — Photon can of course change its schema later, so this is a
 * snapshot, not a guarantee.
 */

// ---------------------------------------------------------------------------
// Shared scalars / enums
// ---------------------------------------------------------------------------

/** AWSDate scalar, "YYYY-MM-DD". */
export type AWSDate = string;
/** AWSDateTime scalar, ISO 8601. */
export type AWSDateTime = string;

export type SexType = "MALE" | "FEMALE" | "UNKNOWN";

/** DEA controlled-substance schedule. Confirmed live on Medication.schedule
 *  (see PhotonMedication below) — this is no longer the unverified
 *  reference-site guess the research flagged; it's the real enum name
 *  (`ScheduleType`) and values from introspection. */
export type ControlledSubstanceSchedule = "I" | "II" | "III" | "IV" | "V";

export type PrescriptionState = "DRAFT" | "ACTIVE" | "DEPLETED" | "CANCELED" | "EXPIRED";

export type FillState = "SCHEDULED" | "NEW" | "SENT" | "CANCELED";

export type OrderState = "ROUTING" | "PENDING" | "PLACED" | "COMPLETED" | "CANCELED" | "ERROR";

export type MedicationConceptType = "DRUG" | "PRODUCT" | "PACKAGE";
export type MedicationKind = "RX" | "OTC";

export type PrescriptionScreeningAlertType = "DRUG" | "ALLERGEN" | "CONDITION";
export type PrescriptionScreeningAlertSeverity = "MINOR" | "MODERATE" | "MAJOR";

// ---------------------------------------------------------------------------
// Name / Address
// ---------------------------------------------------------------------------

/** Output shape of Patient.name / Provider.name. */
export interface PhotonName {
  full: string;
  title?: string | null;
  first: string;
  middle?: string | null;
  last: string;
}

/** Input shape for createPatient/updatePatient's `name` argument. */
export interface NameInput {
  title?: string;
  first: string;
  middle?: string;
  last: string;
}

export interface PhotonAddress {
  id: string;
  name?: PhotonName | null;
  street1: string;
  street2?: string | null;
  postalCode: string;
  country: string;
  state: string;
  city: string;
}

/** Confirmed live on AddressInput — matches the research doc exactly. */
export interface AddressInput {
  name?: NameInput;
  street1: string;
  street2?: string;
  postalCode: string;
  country: string;
  state: string;
  city: string;
}

// ---------------------------------------------------------------------------
// Allergies
// ---------------------------------------------------------------------------

/** A catalog allergen, looked up via the `allergens` query (used to resolve
 *  a name/rxcui into the `allergenId` createPatient/updatePatient expects). */
export interface Allergen {
  id: string;
  name: string;
  rxcui?: string | null;
}

/** Confirmed live: `allergies: [AllergenInput]` on createPatient/updatePatient. */
export interface AllergenInput {
  allergenId: string;
  comment?: string;
  onset?: AWSDate;
}

/** An allergy attached to a patient record. NOTE: the research doc claimed
 *  there was no query to read a patient's allergy list back — that turned
 *  out to be wrong; `Patient.allergies: [PatientAllergy]` is real and
 *  readable (confirmed via introspection). `Patient.allergyStatus` is also
 *  readable, as a free-text/enum-ish String rather than the
 *  NOT_DOCUMENTED/NO_KNOWN_ALLERGIES/ALLERGIES_SET enum the docs described —
 *  TODO: confirm the actual allowed values Photon writes into this string
 *  (introspection shows `String`, not an enum, so it may just echo whatever
 *  was passed to allergyStatus on create/update). */
export interface PatientAllergy {
  allergen: Allergen;
  comment?: string | null;
  onset?: AWSDate | null;
}

// ---------------------------------------------------------------------------
// Medications / treatments / medication history
// ---------------------------------------------------------------------------

export interface TreatmentCodes {
  rxcui?: string | null;
  productNDC?: string | null;
  packageNDC?: string | null;
  SKU?: string | null;
  HCPCS?: string | null;
}

/**
 * A catalog medication, returned by the `medications` query. This is the
 * type the controlled-substance gate cares about.
 *
 * `schedule` and `controlled` were flagged by research as unconfirmed
 * (sourced only from a JS-rendered reference site). Both are now CONFIRMED
 * live via GraphQL introspection against the sandbox: `schedule: ScheduleType`
 * (enum I-V, nullable) and `controlled: Boolean!` (non-null) both exist on
 * `Medication`. Treat `controlled` as the primary signal and `schedule` as
 * the DEA class detail; see lib/photon/eligibility.ts for how these feed the
 * safety gate, including the fallback for when a medication can't be looked
 * up at all.
 */
export interface PhotonMedication {
  id: string;
  name: string;
  codes: TreatmentCodes;
  type?: MedicationKind | null;
  concept: MedicationConceptType;
  schedule?: ControlledSubstanceSchedule | null;
  controlled: boolean;
  brandName?: string | null;
  genericName?: string | null;
  strength?: string | null;
  form?: string | null;
  manufacturer?: string | null;
  description?: string | null;
}

/** Confirmed live: `medicationHistory: [MedHistoryInput]` on
 *  createPatient/updatePatient uses `medicationId` (not `treatmentId`) —
 *  this resolves the research doc's naming-conflict flag for *this*
 *  argument specifically (createPrescription's argument is a separate,
 *  differently-named field — see CreatePrescriptionInput below). */
export interface MedHistoryInput {
  medicationId?: string;
  medicalEquipmentId?: string;
  substanceId?: string;
  active: boolean;
  comment?: string;
}

/** One entry in Patient.medicationHistory. Only `medication`/`comment`/
 *  `active` are populated for history synced in via MedHistoryInput; when a
 *  history entry originated from an actual Photon-issued prescription,
 *  `prescription` is populated too (fills/daysSupply/refills live there —
 *  see Prescription below — not on this wrapper). */
export interface PatientMedication {
  prescription?: Prescription | null;
  medication?: PhotonMedication | null;
  medicalEquipment?: { id: string; name: string } | null;
  substance?: { id: string; name: string } | null;
  comment?: string | null;
  active: boolean;
}

// ---------------------------------------------------------------------------
// Patient
// ---------------------------------------------------------------------------

export interface Patient {
  id: string;
  externalId?: string | null;
  name: PhotonName;
  dateOfBirth: AWSDate;
  sex: SexType;
  gender?: string | null;
  email?: string | null;
  phone?: string | null;
  allergies?: PatientAllergy[] | null;
  /** Free-text field on the live schema (String, not the enum the docs
   *  described) — see the TODO on PatientAllergy above. */
  allergyStatus?: string | null;
  medicationHistory?: PatientMedication[] | null;
  address?: PhotonAddress | null;
}

/** Confirmed live against the `api` domain's createPatient mutation. Matches
 *  the research doc's required fields (name, dateOfBirth, sex, phone) plus
 *  several optional fields introspection revealed the doc didn't mention
 *  (gender, email, allergyStatus, address, preferredPharmacies). */
export interface CreatePatientInput {
  externalId?: string;
  name: NameInput;
  dateOfBirth: AWSDate;
  sex: SexType;
  gender?: string;
  email?: string;
  /** AWSPhone scalar — Photon's docs don't publish the exact validation
   *  regex; send E.164 (e.g. "+15555550123") to be safe. */
  phone: string;
  allergies?: AllergenInput[];
  allergyStatus?: string;
  medicationHistory?: MedHistoryInput[];
  address?: AddressInput;
  preferredPharmacies?: string[];
}

// ---------------------------------------------------------------------------
// Prescriptions / fills / orders
// ---------------------------------------------------------------------------

export interface Diagnosis {
  type: string;
  code: string;
  name: string;
}

export interface Prescription {
  id: string;
  externalId?: string | null;
  state: PrescriptionState;
  dispenseAsWritten?: boolean | null;
  dispenseQuantity: number;
  dispenseUnit: string;
  refillsAllowed: number;
  refillsRemaining: number;
  fillsAllowed: number;
  fillsRemaining: number;
  daysSupply?: number | null;
  instructions: string;
  notes?: string | null;
  diagnoses?: Diagnosis[] | null;
  effectiveDate: AWSDate;
  doNotFillBeforeDate?: AWSDate | null;
  expirationDate: AWSDate;
  writtenAt: AWSDateTime;
  fills?: Fill[];
}

export interface Fill {
  id: string;
  state: FillState;
  requestedAt: AWSDateTime;
  filledAt?: AWSDateTime | null;
}

export interface Order {
  id: string;
  externalId?: string | null;
  state: OrderState;
  fills: Fill[];
  createdAt: AWSDateTime;
}

/**
 * Confirmed live against the `api` domain's createPrescription mutation.
 * This RESOLVES the research doc's medicationId-vs-treatmentId naming
 * conflict: the real argument is **`treatmentId`**. Note the live schema
 * marks `treatmentId` as nullable (an alternative is `templateId`, for
 * prescribing off a saved template) — our wrapper still requires it since
 * the template path isn't implemented here.
 */
export interface CreatePrescriptionInput {
  patientId: string;
  treatmentId: string;
  dispenseQuantity: number;
  dispenseUnit: string;
  daysSupply?: number;
  refillsAllowed?: number;
  fillsAllowed?: number;
  dispenseAsWritten?: boolean;
  effectiveDate?: AWSDate;
  doNotFillBeforeDate?: AWSDate;
  instructions: string;
  notes?: string;
  externalId?: string;
  /** Diagnosis IDs, per the live schema (`diagnoses: [ID]`) — not inline
   *  Diagnosis objects. TODO: docs never explained where a diagnosis ID
   *  comes from (no `diagnoses` query was found); leave empty unless/until
   *  that's confirmed. */
  diagnoses?: string[];
}

export interface CreatePrescriptionResult {
  id: string;
  state: PrescriptionState;
  writtenAt: AWSDateTime;
}

// ---------------------------------------------------------------------------
// Prescription screening (drug/allergen interaction check)
// ---------------------------------------------------------------------------

/** Confirmed live on the `clinical` domain: `treatment: DraftedPrescriptionTreatmentInput!`
 *  wraps a bare `{ id }`, it is not a flat `treatmentId` field. */
export interface DraftedPrescriptionInput {
  id?: string;
  dispenseAsWritten?: boolean;
  dispenseQuantity?: number;
  dispenseUnit?: string;
  fillsAllowed?: number;
  fillsRemaining?: number;
  daysSupply?: number;
  instructions?: string;
  notes?: string;
  effectiveDate?: AWSDate;
  doNotFillBeforeDate?: AWSDate;
  expirationDate?: AWSDate;
  writtenAt?: AWSDateTime;
  treatment: { id: string };
}

export type PrescriptionScreeningAlertInvolvedEntity =
  | { __typename: "PrescriptionScreeningAlertInvolvedAllergen"; id: string; name: string }
  | { __typename: "PrescriptionScreeningAlertInvolvedDraftedPrescription"; id: string; name: string }
  | { __typename: "PrescriptionScreeningAlertInvolvedExistingPrescription"; id: string; name: string };

export interface PrescriptionScreeningAlert {
  type: PrescriptionScreeningAlertType;
  description: string;
  /** Confirmed live enum values: MINOR, MODERATE, MAJOR (the docs left this
   *  fully unconfirmed). */
  severity: PrescriptionScreeningAlertSeverity;
  involvedEntities: PrescriptionScreeningAlertInvolvedEntity[];
}

export interface PrescriptionScreenResult {
  alerts: PrescriptionScreeningAlert[];
}

// ---------------------------------------------------------------------------
// Typed error surfaced by createPrescription() specifically. Re-exported
// from lib/photon/api.ts for convenience; defined here since it's a data
// shape callers pattern-match on, not client plumbing.
// ---------------------------------------------------------------------------

/** M2M tokens in this app's configuration are confirmed (via a live token
 *  exchange during this build) to be granted read:patient, write:patient,
 *  read:prescription, read:order, write:order, write:invite, read:invite,
 *  read:organization — and NOT write:prescription. Any createPrescription
 *  call is therefore expected to fail permission checks until this app
 *  authenticates as a provider user instead of the M2M client. Calling code
 *  should catch this specifically (see lib/photon/client.ts's
 *  PhotonGraphQLError.isPermissionDenied) rather than treat it as a generic
 *  failure. */
export interface PhotonScopeLimitation {
  reason: "m2m-token-cannot-write-prescriptions";
  message: string;
}
