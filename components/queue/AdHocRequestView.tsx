"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Pill, User } from "lucide-react";

import { ChatPanel } from "@/components/chat/ChatPanel";
import { DebugTracePanel } from "@/components/chat/DebugTracePanel";
import { useTriageSession } from "@/components/chat/useTriageSession";
import { ClinicianViewBadge } from "./ClinicianViewBadge";
import { ExplainerPanel } from "./ExplainerPanel";
import type { ChatItem, PatientOption } from "@/lib/chat/types";

export const DEMO_MEDICATION_OPTIONS = [
  "Sertraline 50mg",
  "Bupropion XL 150mg",
  "Lamotrigine 100mg",
  "Aripiprazole 10mg",
  "Alprazolam 0.5mg",
  "Clonazepam 1mg",
  "Adderall (Amphetamine) 15mg",
];

/**
 * The original single-request flow: pick a patient/medication, submit, watch
 * one request triage live. Kept as a secondary mode (reachable via "New
 * ad-hoc request" from the queue view) rather than replaced - the queue is a
 * better default demo of "your queue triages itself", but a clinician still
 * needs a way to triage a one-off request that didn't arrive through
 * whatever inbound channel feeds the queue.
 */
export function AdHocRequestView({
  patients,
  loadingPatients,
  patientsError,
  onBackToQueue,
}: {
  patients: PatientOption[];
  loadingPatients: boolean;
  patientsError: string | null;
  onBackToQueue: () => void;
}) {
  const [patientId, setPatientId] = useState("");
  const [medicationName, setMedicationName] = useState(DEMO_MEDICATION_OPTIONS[0]);
  const [requestNote, setRequestNote] = useState("");

  const { items, isRunning, startTriage, resolveConfirm, undoDraftNote, reset } = useTriageSession();

  // Derived, not effect-driven: patientId starts empty (the shared fetch in
  // app/page.tsx hasn't resolved yet), and a native <select> visually shows
  // its first <option> regardless of whether the controlled value matches
  // anything - so without falling back to the first loaded patient here,
  // the picker LOOKS like a patient is selected while selectedPatient is
  // really undefined and the submit button stays disabled until the user
  // manually reselects. Computed during render rather than via
  // useEffect+setState (which would trigger an extra render for no reason
  // React itself can't already give us for free).
  const effectivePatientId = patientId || patients[0]?.id || "";
  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === effectivePatientId),
    [patients, effectivePatientId]
  );

  const toolItems = useMemo(
    () => items.filter((i): i is Extract<ChatItem, { kind: "tool" }> => i.kind === "tool"),
    [items]
  );

  const medicationOptions = useMemo(() => {
    const known = selectedPatient?.medications ?? [];
    return Array.from(new Set([...known, ...DEMO_MEDICATION_OPTIONS]));
  }, [selectedPatient]);

  function handlePatientChange(id: string) {
    setPatientId(id);
    const patient = patients.find((p) => p.id === id);
    setMedicationName(patient?.medications[0] ?? DEMO_MEDICATION_OPTIONS[0]);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!selectedPatient || !medicationName || isRunning) return;
    startTriage({
      patientId: selectedPatient.id,
      patientName: selectedPatient.name,
      medicationName,
      requestNote: requestNote.trim() || undefined,
    });
    setRequestNote("");
  }

  return (
    // Below lg, the explainer stacks above the chat box in normal flow (both
    // full width) - there's no room for a side-by-side layout on a phone
    // screen, and stacking beats hiding it outright. At lg+, the explainer
    // switches to absolute positioning off the chat box's left edge instead
    // of sharing space in the flow, so the chat box's own width (and
    // therefore the page's centering of it) depends only on itself.
    // Otherwise sharing flex space would nudge the chat off-center, the same
    // class of bug the queue view's centering fix addressed.
    <div className="relative flex w-full max-w-2xl flex-col gap-4 lg:block">
      <div className="w-full lg:absolute lg:right-full lg:top-0 lg:mr-4 lg:w-[20rem]">
        <ExplainerPanel
          title="What is this?"
          who="The same clinician using the refill queue, now handling one request that didn't come through it - e.g. a phone call."
          what="Picking a patient and medication, then watching the assistant check it live against Photon's records, step by step, before you confirm or decline."
          trace={<DebugTracePanel items={toolItems} />}
        />
      </div>

      <div className="flex h-[75vh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm lg:h-[min(46rem,100vh-4rem)]">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-5 py-3.5">
          <div className="min-w-0">
            {isRunning || items.length > 0 ? (
              <>
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-semibold text-navy">
                    Triaging &middot; {selectedPatient?.name ?? "-"}
                  </p>
                  <ClinicianViewBadge label="Clinician workspace" />
                </div>
                <p className="truncate text-xs text-foreground/45">{medicationName}</p>
              </>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-navy">Refill Assistant</p>
                  <ClinicianViewBadge label="Clinician workspace" />
                </div>
                <p className="text-xs text-foreground/45">
                  Psychiatry refill triage &middot; live against Photon&apos;s sandbox
                </p>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {items.length > 0 && (
              <button
                type="button"
                onClick={reset}
                className="cursor-pointer rounded-photon border border-border px-3 py-1.5 text-xs font-medium text-foreground/60 transition-colors hover:bg-surface-muted"
              >
                New session
              </button>
            )}
            <button
              type="button"
              onClick={onBackToQueue}
              className="cursor-pointer rounded-photon bg-cyan px-5 py-2.5 text-sm font-semibold text-navy shadow-sm transition-transform hover:brightness-95 active:scale-[0.97]"
            >
              Back to queue
            </button>
          </div>
        </header>

        <ChatPanel items={items} onResolve={resolveConfirm} onUndo={undoDraftNote} className="min-h-0" />

        <form onSubmit={handleSubmit} className="shrink-0 border-t border-border bg-surface p-3">
          <div className="mb-2 flex flex-wrap gap-2">
            <div className="relative">
              <User
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground/40"
                aria-hidden
              />
              <select
                value={effectivePatientId}
                onChange={(e) => handlePatientChange(e.target.value)}
                disabled={loadingPatients || patients.length === 0}
                className="cursor-pointer rounded-full border border-border bg-surface-muted py-1 pl-7 pr-3 text-xs font-medium text-foreground/75 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {patients.length === 0 && (
                  <option value="">{loadingPatients ? "Loading patients…" : "No patients found"}</option>
                )}
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative">
              <Pill
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground/40"
                aria-hidden
              />
              <select
                value={medicationName}
                onChange={(e) => setMedicationName(e.target.value)}
                className="cursor-pointer rounded-full border border-border bg-surface-muted py-1 pl-7 pr-3 text-xs font-medium text-foreground/75"
              >
                {medicationOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-1.5 rounded-photon border border-border bg-surface px-1.5 py-1 shadow-sm">
            <input
              type="text"
              value={requestNote}
              onChange={(e) => setRequestNote(e.target.value)}
              placeholder="Add a note (optional) - e.g. patient says it fell in the sink"
              className="flex-1 bg-transparent px-2 py-1.5 text-sm text-foreground placeholder:text-foreground/35 focus:outline-none"
            />
            <button
              type="submit"
              disabled={isRunning || !selectedPatient}
              aria-label="Request refill"
              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-cyan text-navy transition-transform active:scale-[0.93] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isRunning ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-navy/30 border-t-navy" />
              ) : (
                <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4 translate-x-[1px]" aria-hidden>
                  <path
                    d="M4 10h11.5M11 5l5 5-5 5"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </button>
          </div>

          {patientsError && (
            <p className="mt-2 text-xs text-warning">
              Couldn&apos;t load seeded patients: {patientsError}. Run <code>npm run seed:sandbox</code> and
              refresh.
            </p>
          )}
          {!loadingPatients && !patientsError && patients.length === 0 && (
            <p className="mt-2 text-xs text-foreground/50">
              No patients found in the connected Photon sandbox org. Run <code>npm run seed:sandbox</code>, then
              refresh.
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
