/**
 * Seeds Photon's sandbox (Neutron) org with a handful of realistic test
 * patients so the triage demo has real data to query.
 *
 * Photon has no dedicated "create test patient" mutation - createPatient
 * against the sandbox IS the seeding mechanism (confirmed live: the
 * `api` domain's createPatient mutation works fine with the M2M
 * client-credentials token; unlike createPrescription, patient writes ARE
 * in this token's granted scope - see lib/photon/api.ts's createPrescription
 * doc comment for the contrast).
 *
 * Run with:
 *   npm run seed:sandbox
 *
 * GOTCHA - "server-only": lib/photon/client.ts imports the `server-only`
 * package to make sure it can never end up in a client bundle. That package
 * throws unconditionally unless the `react-server` module-resolution
 * condition is set (Next.js's own bundler sets this automatically for
 * server code; a plain `tsx`/`node` process does not). The npm script below
 * therefore runs this file as `tsx --conditions react-server ...` - see
 * package.json. If you invoke this file directly with a bare `tsx
 * scripts/seed-sandbox.ts`, importing lib/photon/api.ts will throw
 * immediately with a "cannot be imported from a Client Component" error;
 * that's `server-only` doing its job outside the context it expects, not a
 * bug in this script.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Next.js auto-loads .env.local for `next dev`/`build`/`start`, but this is
 * a standalone script run via tsx, so nothing loads it for us. No `dotenv`
 * package is installed in this project, so this is a small dependency-free
 * parser rather than pulling one in for three env vars.
 */
function loadEnvLocal(): void {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) {
    console.warn(`[seed-sandbox] No .env.local found at ${envPath} - relying on already-exported env vars.`);
    return;
  }
  const contents = readFileSync(envPath, "utf8");
  for (const rawLine of contents.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    const isQuoted = (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"));
    if (isQuoted) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvLocal();

// Imports below run AFTER loadEnvLocal() only because static imports whose
// side effects merely *define* functions (rather than read process.env at
// module-evaluation time) are safe regardless of order - lib/photon/client.ts
// reads PHOTON_CLIENT_ID/SECRET lazily, inside fetchNewToken(), not at
// import time. Still, keeping loadEnvLocal() as the first statement in this
// file (not after the imports) documents the intent clearly.
import {
  createPatient,
  listPatients,
  lookupAllergens,
  searchMedications,
} from "../lib/photon/api";
import { getCachedTokenScope, photonRequest } from "../lib/photon/client";
import type {
  Allergen,
  AllergenInput,
  CreatePatientInput,
  MedHistoryInput,
  Patient,
  PhotonMedication,
} from "../lib/photon/types";

interface SeedAllergyDef {
  /** Search term against the `allergens` catalog query. */
  searchTerm: string;
  comment?: string;
}

interface SeedMedicationDef {
  /** Search term against the `medications` catalog query. */
  searchTerm: string;
  /** Used to prefer an exact genericName match among search results, since
   *  Photon's catalog returns combination products too (e.g. searching
   *  "lisinopril" also returns Zestoretic, a lisinopril+HCTZ combo). */
  preferGenericName: string;
  comment?: string;
}

interface SeedPatientDef {
  externalId: string;
  name: { first: string; last: string };
  dateOfBirth: string;
  sex: "MALE" | "FEMALE" | "UNKNOWN";
  /** E.164-ish - Photon's AWSPhone scalar validation isn't documented, so
   *  this format is a defensive best guess (see CreatePatientInput's phone
   *  field comment in lib/photon/types.ts). */
  phone: string;
  allergyStatus: string;
  medications: SeedMedicationDef[];
  allergies: SeedAllergyDef[];
}

/**
 * Five realistic-ish patients. The first three (Alvarez/Whitfield/Natarajan)
 * predate the psychiatry reframe and are left as-is - harmless extra
 * dropdown entries, and Natarajan's Sertraline history is still psych-
 * relevant. Chen and Vasquez were added specifically for the reframe: real
 * controlled-substance histories (a Schedule II stimulant, a Schedule IV
 * benzodiazepine) so the demo's centerpiece safety-gating story has real
 * Photon-side data behind it, not just the DEMO_MEDICATION_OPTIONS picker
 * override in app/page.tsx.
 */
const SEED_PATIENTS: SeedPatientDef[] = [
  {
    externalId: "photon-lab-seed-maria-alvarez",
    name: { first: "Maria", last: "Alvarez" },
    dateOfBirth: "1978-05-14",
    sex: "FEMALE",
    phone: "+14155550101",
    allergyStatus: "NO_KNOWN_ALLERGIES",
    medications: [
      {
        searchTerm: "Lisinopril 10 mg Oral tablet",
        preferGenericName: "Lisinopril",
        comment: "Hypertension maintenance, once daily.",
      },
    ],
    allergies: [],
  },
  {
    externalId: "photon-lab-seed-james-whitfield",
    name: { first: "James", last: "Whitfield" },
    dateOfBirth: "1955-11-02",
    sex: "MALE",
    phone: "+14155550102",
    allergyStatus: "ALLERGIES_SET",
    medications: [
      {
        searchTerm: "Atorvastatin 20 mg Oral tablet, coated",
        preferGenericName: "Atorvastatin",
        comment: "Hyperlipidemia, once daily at bedtime.",
      },
    ],
    allergies: [{ searchTerm: "penicillin G", comment: "Hives on exposure, reported ~2010." }],
  },
  {
    externalId: "photon-lab-seed-priya-natarajan",
    name: { first: "Priya", last: "Natarajan" },
    dateOfBirth: "1990-08-22",
    sex: "FEMALE",
    phone: "+14155550103",
    allergyStatus: "ALLERGIES_SET",
    medications: [
      {
        searchTerm: "Sertraline 50 mg Oral tablet",
        preferGenericName: "Sertraline",
        comment: "Generalized anxiety disorder, once daily.",
      },
    ],
    allergies: [{ searchTerm: "sulfamethoxazole", comment: "Rash; avoid sulfa antibiotics." }],
  },
  {
    externalId: "photon-lab-seed-marcus-chen",
    name: { first: "Marcus", last: "Chen" },
    dateOfBirth: "1996-02-11",
    sex: "MALE",
    phone: "+14155550104",
    allergyStatus: "NO_KNOWN_ALLERGIES",
    medications: [
      {
        searchTerm: "Adderall",
        preferGenericName: "Amphetamine",
        comment: "ADHD, Schedule II - deliberately picked to exercise the controlled-substance review gate with real Photon-side history.",
      },
    ],
    allergies: [],
  },
  {
    externalId: "photon-lab-seed-elena-vasquez",
    name: { first: "Elena", last: "Vasquez" },
    dateOfBirth: "1983-07-29",
    sex: "FEMALE",
    phone: "+14155550105",
    allergyStatus: "ALLERGIES_SET",
    medications: [
      {
        searchTerm: "Clonazepam 1 mg Oral tablet",
        preferGenericName: "Clonazepam",
        comment: "Panic disorder, Schedule IV benzodiazepine.",
      },
      {
        searchTerm: "Lamotrigine 100 mg Oral tablet",
        preferGenericName: "Lamotrigine",
        comment: "Mood stabilizer, not controlled - a routine-path refill candidate on the same patient as a controlled one.",
      },
    ],
    allergies: [{ searchTerm: "codeine", comment: "Nausea/vomiting on exposure, reported 2015." }],
  },
];

function pickBestMedicationMatch(candidates: PhotonMedication[], preferGenericName: string): PhotonMedication | null {
  if (candidates.length === 0) return null;
  const exact = candidates.find((m) => m.genericName?.toLowerCase() === preferGenericName.toLowerCase());
  return exact ?? candidates[0];
}

function pickBestAllergenMatch(candidates: Allergen[], searchTerm: string): Allergen | null {
  if (candidates.length === 0) return null;
  const exact = candidates.find((a) => a.name.toLowerCase() === searchTerm.toLowerCase());
  return exact ?? candidates[0];
}

async function resolveMedicationHistory(defs: SeedMedicationDef[]): Promise<MedHistoryInput[]> {
  const entries: MedHistoryInput[] = [];
  for (const def of defs) {
    const candidates = await searchMedications(def.searchTerm);
    const match = pickBestMedicationMatch(candidates, def.preferGenericName);
    if (!match) {
      console.warn(
        `[seed-sandbox]   No catalog match for medication "${def.searchTerm}" - skipping this history entry ` +
          `(this patient will be created without it rather than fail the whole run).`
      );
      continue;
    }
    console.log(`[seed-sandbox]   Matched "${def.searchTerm}" -> ${match.name} (${match.id})`);
    entries.push({ medicationId: match.id, active: true, comment: def.comment });
  }
  return entries;
}

async function resolveAllergies(defs: SeedAllergyDef[]): Promise<AllergenInput[]> {
  const entries: AllergenInput[] = [];
  for (const def of defs) {
    const candidates = await lookupAllergens(def.searchTerm);
    const match = pickBestAllergenMatch(candidates, def.searchTerm);
    if (!match) {
      console.warn(`[seed-sandbox]   No allergen catalog match for "${def.searchTerm}" - skipping.`);
      continue;
    }
    console.log(`[seed-sandbox]   Matched allergen "${def.searchTerm}" -> ${match.name} (${match.id})`);
    entries.push({ allergenId: match.id, comment: def.comment });
  }
  return entries;
}

/**
 * Best-effort idempotency check. Photon's `PatientFilter` only exposes a
 * `name` field (confirmed via introspection) - there's no filter by
 * externalId - so this can only do a fuzzy "does a patient with this exact
 * full name and date of birth already exist" check, not a guaranteed
 * dedupe. Re-running this script will therefore still be safe in the common
 * case but could theoretically create a duplicate if Photon's name search
 * doesn't return an existing match for some reason.
 */
async function findExistingSeedPatient(fullName: string, dateOfBirth: string): Promise<Patient | null> {
  const matches = await listPatients({ name: fullName });
  return matches.find((p) => p.name.full === fullName && p.dateOfBirth === dateOfBirth) ?? null;
}

async function seedPatient(def: SeedPatientDef): Promise<{ id: string; created: boolean }> {
  const fullName = `${def.name.first} ${def.name.last}`;
  console.log(`\n[seed-sandbox] ${fullName} (${def.dateOfBirth})`);

  const existing = await findExistingSeedPatient(fullName, def.dateOfBirth);
  if (existing) {
    console.log(`[seed-sandbox]   Already exists as patient ${existing.id} - skipping create.`);
    return { id: existing.id, created: false };
  }

  const [medicationHistory, allergies] = await Promise.all([
    resolveMedicationHistory(def.medications),
    resolveAllergies(def.allergies),
  ]);

  const input: CreatePatientInput = {
    externalId: def.externalId,
    name: { first: def.name.first, last: def.name.last },
    dateOfBirth: def.dateOfBirth,
    sex: def.sex,
    phone: def.phone,
    allergyStatus: def.allergyStatus,
    medicationHistory: medicationHistory.length ? medicationHistory : undefined,
    allergies: allergies.length ? allergies : undefined,
  };

  const patient = await createPatient(input);
  console.log(`[seed-sandbox]   Created patient ${patient.id}.`);
  return { id: patient.id, created: true };
}

interface OrganizationSanityCheck {
  id: string;
  name: string;
}

/** Not part of lib/photon/queries.ts's documented operation list - a small
 *  inline sanity check so a misconfigured token fails fast with a clear
 *  message instead of a confusing error partway through seeding. */
async function checkOrganizationConnectivity(): Promise<OrganizationSanityCheck> {
  const data = await photonRequest<{ organization: OrganizationSanityCheck }>(
    "api",
    `query OrganizationSanityCheck { organization { id name } }`
  );
  return data.organization;
}

async function main(): Promise<void> {
  console.log("[seed-sandbox] Authenticating against Photon sandbox (Neutron)...");
  const org = await checkOrganizationConnectivity();
  console.log(`[seed-sandbox] Connected as organization "${org.name}" (${org.id}).`);
  const scope = getCachedTokenScope();
  if (scope) console.log(`[seed-sandbox] Token scope: ${scope}`);

  const results: { name: string; id: string; created: boolean }[] = [];
  for (const def of SEED_PATIENTS) {
    const result = await seedPatient(def);
    results.push({ name: `${def.name.first} ${def.name.last}`, ...result });
  }

  console.log("\n[seed-sandbox] Summary:");
  for (const r of results) {
    console.log(`  ${r.created ? "created" : "existing"}  ${r.name.padEnd(20)} ${r.id}`);
  }
  console.log("\n[seed-sandbox] Done.");
}

main().catch((error) => {
  console.error("\n[seed-sandbox] Failed:", error instanceof Error ? error.message : error);
  if (error instanceof Error && error.stack) console.error(error.stack);
  process.exitCode = 1;
});
