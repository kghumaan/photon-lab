import { NextResponse } from "next/server";

import { listPatients } from "@/lib/photon/api";
import type { PatientOption } from "@/lib/chat/types";

export const runtime = "nodejs";

/**
 * GET /api/agent/patients
 *
 * Powers the demo's plain-select patient/medication picker (app/page.tsx),
 * not part of the triage agent loop itself. Lists patients from the
 * connected Photon sandbox org and narrows down to scripts/seed-sandbox.ts's
 * seeded set by its `photon-lab-seed-` externalId prefix, so a sandbox org
 * that has accumulated other test data over time still shows a short,
 * curated picker list. Falls back to the full (capped) list if none match
 * that prefix (the org was seeded before this prefix existed, or a developer
 * created patients some other way), rather than showing an empty picker.
 */

const SEED_EXTERNAL_ID_PREFIX = "photon-lab-seed-";

export async function GET() {
  try {
    const patients = await listPatients(undefined, 50);
    const seeded = patients.filter((p) => p.externalId?.startsWith(SEED_EXTERNAL_ID_PREFIX));
    const pool = seeded.length > 0 ? seeded : patients;

    const options: PatientOption[] = pool.map((p) => {
      const medicationNames = (p.medicationHistory ?? [])
        .map((entry) => entry.medication?.name ?? entry.medication?.genericName ?? entry.medication?.brandName)
        .filter((name): name is string => Boolean(name));
      return {
        id: p.id,
        name: p.name.full,
        medications: Array.from(new Set(medicationNames)),
      };
    });

    return NextResponse.json({ patients: options });
  } catch (error) {
    console.error("[api/agent/patients] failed to list patients:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load patients from Photon." },
      { status: 502 }
    );
  }
}
