"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Pill, User } from "lucide-react";

import { ChatPanel } from "@/components/chat/ChatPanel";
import { DebugTracePanel } from "@/components/chat/DebugTracePanel";
import { useTriageSession } from "@/components/chat/useTriageSession";
import type { ChatItem, PatientOption } from "@/lib/chat/types";

/**
 * The actual demo page: a plain patient/medication picker wired to
 * useTriageSession, plus the live ChatPanel underneath it. Patients come
 * from GET /api/agent/patients (scripts/seed-sandbox.ts's seeded set, read
 * live from Photon's sandbox). The medication list mixes each patient's own
 * medication history with a few curated options chosen to exercise the
 * different triage paths (see lib/agent/triage.ts's gating logic) without
 * needing a real clinical free-text parser for this MVP: a plain refill, a
 * dose change on file, and a controlled substance.
 */

const DEMO_MEDICATION_OPTIONS = [
  "Lisinopril 10mg",
  "Lisinopril 20mg",
  "Atorvastatin 20mg",
  "Sertraline 50mg",
  "Alprazolam 0.5mg",
];

export default function Home() {
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [loadingPatients, setLoadingPatients] = useState(true);
  const [patientsError, setPatientsError] = useState<string | null>(null);
  const [patientId, setPatientId] = useState("");
  const [medicationName, setMedicationName] = useState(DEMO_MEDICATION_OPTIONS[0]);
  const [requestNote, setRequestNote] = useState("");

  const { items, isRunning, startTriage, resolveConfirm, undoDraftNote, reset } = useTriageSession();

  useEffect(() => {
    let cancelled = false;

    async function loadPatients() {
      try {
        const response = await fetch("/api/agent/patients");
        const body = await response.json();
        if (!response.ok) {
          throw new Error((typeof body?.error === "string" && body.error) || "Failed to load patients.");
        }
        if (cancelled) return;
        const list: PatientOption[] = body.patients ?? [];
        setPatients(list);
        if (list.length > 0) {
          setPatientId(list[0].id);
          setMedicationName(list[0].medications[0] ?? DEMO_MEDICATION_OPTIONS[0]);
        }
      } catch (error) {
        if (!cancelled) {
          setPatientsError(error instanceof Error ? error.message : "Failed to load patients.");
        }
      } finally {
        if (!cancelled) setLoadingPatients(false);
      }
    }

    loadPatients();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedPatient = useMemo(() => patients.find((p) => p.id === patientId), [patients, patientId]);

  // The main ChatPanel renders every item, including tool steps (as short
  // plain-language FriendlyStepLine entries — see ChatPanel.tsx). The
  // DebugTracePanel off to the side renders the SAME tool items again, in
  // full technical detail — not a filtered-down view, a differently-styled
  // one of the same underlying data.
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
    <div className="relative flex min-h-screen items-center justify-center p-4 sm:p-8">
      {/* Ambient gradient backdrop — back down to Photon's actual two-color
          diagonal (coral → indigo), not cyan. Two big soft blobs, calmer/
          slower drift than the previous pass (that one had too much motion).
          `fixed`, not `absolute` inside an `overflow-hidden` parent — the
          earlier version clipped the parent to the viewport to hide blob
          overflow, which also clipped and made unreachable the actual
          content box whenever it was taller than the viewport (no scroll
          bug). `fixed` sits independently behind everything regardless of
          document height, so the page can scroll normally if it ever needs
          to. */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#fdf1ee]" aria-hidden>
        <div
          className="absolute -left-1/4 -top-1/4 h-[70vw] w-[70vw] rounded-full opacity-55 blur-[100px]"
          style={{ background: "#f2654a", animation: "photon-drift 26s ease-in-out infinite" }}
        />
        <div
          className="absolute -bottom-1/4 -right-1/4 h-[68vw] w-[68vw] rounded-full opacity-50 blur-[100px]"
          style={{ background: "#5b4fc4", animation: "photon-drift 30s ease-in-out infinite -14s" }}
        />
      </div>

      {/* Two sibling boxes: the clinician-facing chat (concise) and, off to
          the side, a separate bounded debug panel for the technical trace.
          Not one box with a debug section inside it — a fully separate
          container, same treatment (rounded-2xl/border/shadow) as a peer. */}
      <div className="relative flex w-full max-w-4xl flex-col items-stretch gap-4 lg:flex-row lg:items-start">
        <div className="flex h-[min(46rem,100vh-4rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm">
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-5 py-3.5">
            <div className="min-w-0">
              {isRunning || items.length > 0 ? (
                <>
                  <p className="truncate text-sm font-semibold text-navy">
                    Triaging &middot; {selectedPatient?.name ?? "—"}
                  </p>
                  <p className="truncate text-xs text-foreground/45">{medicationName}</p>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-navy">Photon Agent</p>
                  <p className="text-xs text-foreground/45">Refill triage, live against Photon&apos;s sandbox</p>
                </>
              )}
            </div>
            {items.length > 0 && (
              <button
                type="button"
                onClick={reset}
                className="shrink-0 rounded-photon border border-border px-3 py-1.5 text-xs font-medium text-foreground/60 transition-colors hover:bg-surface-muted"
              >
                New session
              </button>
            )}
          </header>

          <ChatPanel
            items={items}
            onResolve={resolveConfirm}
            onUndo={undoDraftNote}
            className="min-h-0"
          />

          <form onSubmit={handleSubmit} className="shrink-0 border-t border-border bg-surface p-3">
            <div className="mb-2 flex flex-wrap gap-2">
              <div className="relative">
                <User
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-foreground/40"
                  aria-hidden
                />
                <select
                  value={patientId}
                  onChange={(e) => handlePatientChange(e.target.value)}
                  disabled={loadingPatients || patients.length === 0}
                  className="rounded-full border border-border bg-surface-muted py-1 pl-7 pr-3 text-xs font-medium text-foreground/75 disabled:opacity-50"
                >
                  {patients.length === 0 && <option value="">No patients found</option>}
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
                  className="rounded-full border border-border bg-surface-muted py-1 pl-7 pr-3 text-xs font-medium text-foreground/75"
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
                placeholder="Add a note (optional) — e.g. patient says it fell in the sink"
                className="flex-1 bg-transparent px-2 py-1.5 text-sm text-foreground placeholder:text-foreground/35 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isRunning || !selectedPatient}
                aria-label="Request refill"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cyan text-navy transition-transform active:scale-[0.93] disabled:opacity-40"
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

        <DebugTracePanel items={toolItems} />
      </div>
    </div>
  );
}
