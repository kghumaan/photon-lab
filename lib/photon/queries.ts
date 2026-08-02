import { gql } from "graphql-request";

/**
 * Raw GraphQL operations against Photon's Clinical API.
 *
 * Domain split (see PhotonDomain in ./client.ts): everything here runs on
 * the `api` domain EXCEPT `PRESCRIPTION_SCREEN_QUERY`, which is `clinical`
 * domain only - that split was confirmed live via introspection while
 * building this client, not assumed from docs.
 */

// ---------------------------------------------------------------------------
// Patient
// ---------------------------------------------------------------------------

/**
 * getPatient - domain: api.
 *
 * Field selection confirmed live via introspection against `Patient` on the
 * `api` domain. `allergies`/`allergyStatus`/`medicationHistory` are included
 * inline here (rather than as separate queries) since Photon exposes them
 * as fields on Patient, not standalone top-level queries.
 */
export const GET_PATIENT_QUERY = gql`
  query GetPatient($id: ID!) {
    patient(id: $id) {
      id
      externalId
      name {
        full
        title
        first
        middle
        last
      }
      dateOfBirth
      sex
      gender
      email
      phone
      allergyStatus
      allergies {
        comment
        onset
        allergen {
          id
          name
          rxcui
        }
      }
      medicationHistory {
        active
        comment
        medication {
          id
          name
          brandName
          genericName
          strength
          form
          schedule
          controlled
        }
      }
    }
  }
`;

/**
 * getMedicationHistory - domain: api.
 *
 * A narrower version of GET_PATIENT_QUERY for callers that only need the
 * refill-eligibility inputs (see lib/photon/eligibility.ts). NOTE: as the
 * research flagged, `PatientMedication` (what `medicationHistory` returns)
 * does not itself carry last-fill-date / days-supply / refills-remaining -
 * those live on `Prescription`, which is only populated here when the
 * history entry originated from a Photon-issued prescription (as opposed to
 * one synced in via MedHistoryInput from an external EHR). Callers should
 * expect `prescription` to be null for externally-sourced history.
 */
export const GET_MEDICATION_HISTORY_QUERY = gql`
  query GetMedicationHistory($id: ID!) {
    patient(id: $id) {
      id
      medicationHistory {
        active
        comment
        medication {
          id
          name
          brandName
          genericName
          schedule
          controlled
        }
        prescription {
          id
          state
          dispenseQuantity
          dispenseUnit
          daysSupply
          refillsAllowed
          refillsRemaining
          fillsAllowed
          fillsRemaining
          effectiveDate
          expirationDate
          writtenAt
          fills {
            id
            state
            requestedAt
            filledAt
          }
        }
      }
    }
  }
`;

/**
 * getAllergies - domain: api.
 *
 * The research doc claimed no query existed to read a patient's allergy
 * list back (only `allergyStatus`). That turned out to be incorrect:
 * `Patient.allergies: [PatientAllergy]` is real and readable (confirmed via
 * introspection). This queries exactly that, plus `allergyStatus` since a
 * caller needs both to know "no allergies documented" vs. "allergies
 * documented, list follows" vs. "not yet asked".
 */
export const GET_ALLERGIES_QUERY = gql`
  query GetAllergies($id: ID!) {
    patient(id: $id) {
      id
      allergyStatus
      allergies {
        comment
        onset
        allergen {
          id
          name
          rxcui
        }
      }
    }
  }
`;

/**
 * lookupAllergens - domain: api.
 *
 * Catalog lookup confirmed live: `allergens(filter: AllergenFilter)`, where
 * `AllergenFilter` has a single optional `name` field (confirmed via
 * introspection - the research doc didn't specify the filter shape). Used
 * to resolve a free-text allergen name into the `allergenId` that
 * createPatient/updatePatient's `allergies: [AllergenInput]` expects.
 */
export const LOOKUP_ALLERGENS_QUERY = gql`
  query LookupAllergens($name: String) {
    allergens(filter: { name: $name }) {
      id
      name
      rxcui
    }
  }
`;

/**
 * createPatient - domain: api.
 *
 * Argument list confirmed live against the `api` domain's createPatient
 * mutation. Superset of the research doc's version (docs only listed
 * externalId/name/dateOfBirth/sex/phone/allergies/medicationHistory;
 * introspection additionally showed gender/email/allergyStatus/address/
 * preferredPharmacies as optional args). Only the documented required
 * fields (name, dateOfBirth, sex, phone) are required by our
 * CreatePatientInput type.
 */
export const CREATE_PATIENT_MUTATION = gql`
  mutation CreatePatient(
    $externalId: ID
    $name: NameInput!
    $dateOfBirth: AWSDate!
    $sex: SexType!
    $gender: String
    $email: AWSEmail
    $phone: AWSPhone!
    $allergies: [AllergenInput]
    $allergyStatus: String
    $medicationHistory: [MedHistoryInput]
    $address: AddressInput
    $preferredPharmacies: [ID]
  ) {
    createPatient(
      externalId: $externalId
      name: $name
      dateOfBirth: $dateOfBirth
      sex: $sex
      gender: $gender
      email: $email
      phone: $phone
      allergies: $allergies
      allergyStatus: $allergyStatus
      medicationHistory: $medicationHistory
      address: $address
      preferredPharmacies: $preferredPharmacies
    ) {
      id
      externalId
      name {
        full
        first
        last
      }
      dateOfBirth
      sex
      phone
    }
  }
`;

/** listPatients - domain: api. Used by scripts/seed-sandbox.ts to check for
 *  already-seeded patients (Photon has no dedicated test-patient mutation,
 *  so the seed script re-runs createPatient idempotently by externalId), and
 *  by app/api/agent/patients/route.ts to power the demo's patient picker,
 *  hence pulling medicationHistory here too, so that route doesn't need a
 *  second query per patient just to list what each one can request a refill
 *  for. */
export const LIST_PATIENTS_QUERY = gql`
  query ListPatients($filter: PatientFilter, $first: Int) {
    patients(filter: $filter, first: $first) {
      id
      externalId
      name {
        full
      }
      dateOfBirth
      medicationHistory {
        medication {
          name
          genericName
          brandName
        }
      }
    }
  }
`;

// ---------------------------------------------------------------------------
// Medication catalog (used to resolve a treatmentId for createPrescription,
// and to power the controlled-substance check in lib/photon/eligibility.ts)
// ---------------------------------------------------------------------------

/** searchMedications - domain: api. `MedicationFilter`'s sub-filters
 *  (DrugFilter/ProductFilter/PackageFilter) weren't fully explored, so this
 *  intentionally exposes only the common `drug: { name }` shape needed for
 *  a name search; extend as needed. TODO: confirm DrugFilter's full field
 *  list via introspection if fuzzy/partial name matching turns out to need
 *  more than `name`. */
export const SEARCH_MEDICATIONS_QUERY = gql`
  query SearchMedications($name: String) {
    medications(filter: { drug: { name: $name } }) {
      id
      name
      brandName
      genericName
      form
      strength
      schedule
      controlled
    }
  }
`;

// ---------------------------------------------------------------------------
// Prescriptions
// ---------------------------------------------------------------------------

/**
 * createPrescription - domain: api.
 *
 * IMPORTANT (see lib/photon/api.ts's createPrescription wrapper for the
 * full explanation): the M2M client-credentials token this app
 * authenticates with is confirmed to lack write:prescription scope. This
 * mutation is written for real and is correct against the live schema
 * (argument name `treatmentId`, confirmed via introspection - resolving the
 * treatmentId-vs-medicationId ambiguity the research flagged) but calling
 * it with an M2M token is expected to fail a permission check.
 */
export const CREATE_PRESCRIPTION_MUTATION = gql`
  mutation CreatePrescription(
    $patientId: ID!
    $treatmentId: ID
    $dispenseQuantity: Float
    $dispenseUnit: String
    $daysSupply: Int
    $refillsAllowed: Int
    $fillsAllowed: Int
    $dispenseAsWritten: Boolean
    $effectiveDate: AWSDate
    $doNotFillBeforeDate: AWSDate
    $instructions: String
    $notes: String
    $externalId: ID
    $diagnoses: [ID]
  ) {
    createPrescription(
      patientId: $patientId
      treatmentId: $treatmentId
      dispenseQuantity: $dispenseQuantity
      dispenseUnit: $dispenseUnit
      daysSupply: $daysSupply
      refillsAllowed: $refillsAllowed
      fillsAllowed: $fillsAllowed
      dispenseAsWritten: $dispenseAsWritten
      effectiveDate: $effectiveDate
      doNotFillBeforeDate: $doNotFillBeforeDate
      instructions: $instructions
      notes: $notes
      externalId: $externalId
      diagnoses: $diagnoses
    ) {
      id
      state
      writtenAt
    }
  }
`;

/** getPrescription - domain: api. Not in the original ask list, but small
 *  and useful alongside getOrderStatus for a triage UI that needs to show
 *  refills remaining / state without walking the full patient record. */
export const GET_PRESCRIPTION_QUERY = gql`
  query GetPrescription($id: ID!) {
    prescription(id: $id) {
      id
      state
      dispenseQuantity
      dispenseUnit
      daysSupply
      refillsAllowed
      refillsRemaining
      fillsAllowed
      fillsRemaining
      instructions
      effectiveDate
      expirationDate
      writtenAt
      fills {
        id
        state
        requestedAt
        filledAt
      }
    }
  }
`;

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

/**
 * getOrderStatus - domain: api.
 *
 * The research doc found no confirmed order/prescription status query and
 * recommended relying on webhooks instead. That's now resolved: `Query.order(id: ID!): Order`
 * exists on both the `api` and `clinical` domains (confirmed via
 * introspection); this uses `api` since that's where the fuller `Order`
 * type (with `fulfillment`/`fulfillments`/`exceptions`) is confirmed.
 * Webhooks remain the better fit for push-based status updates; this query
 * is for on-demand polling (e.g. "what's the status of order X right now").
 */
export const GET_ORDER_STATUS_QUERY = gql`
  query GetOrderStatus($id: ID!) {
    order(id: $id) {
      id
      externalId
      state
      createdAt
      fulfillment {
        type
        state
        carrier
        trackingNumber
      }
      fills {
        id
        state
        requestedAt
        filledAt
      }
    }
  }
`;

// ---------------------------------------------------------------------------
// Interaction / allergy screening
// ---------------------------------------------------------------------------

/**
 * prescriptionScreen - domain: clinical (NOT api - confirmed via
 * introspection; this operation does not exist on the `api` domain).
 *
 * Shape matches the research doc's version almost exactly; the only change
 * is wrapping the drafted prescription's medication reference in
 * `treatment: { id }` per `DraftedPrescriptionInput.treatment:
 * DraftedPrescriptionTreatmentInput!` (confirmed live), rather than a flat
 * field on DraftedPrescriptionInput. `__typename` is added to each
 * `involvedEntities` fragment so callers can discriminate the union in
 * TypeScript (see PrescriptionScreeningAlertInvolvedEntity in ./types.ts).
 */
export const PRESCRIPTION_SCREEN_QUERY = gql`
  query PrescriptionScreen($draftedPrescriptions: [DraftedPrescriptionInput!]!, $patientId: ID!) {
    prescriptionScreen(draftedPrescriptions: $draftedPrescriptions, patientId: $patientId) {
      alerts {
        type
        severity
        description
        involvedEntities {
          ... on PrescriptionScreeningAlertInvolvedAllergen {
            __typename
            id
            name
          }
          ... on PrescriptionScreeningAlertInvolvedDraftedPrescription {
            __typename
            id
            name
          }
          ... on PrescriptionScreeningAlertInvolvedExistingPrescription {
            __typename
            id
            name
          }
        }
      }
    }
  }
`;
