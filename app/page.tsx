"use client";

import { useEffect, useState } from "react";

import { AdHocRequestView } from "@/components/queue/AdHocRequestView";
import { QueueView } from "@/components/queue/QueueView";
import type { PatientOption } from "@/lib/chat/types";

/**
 * Thin shell: owns the shared patients fetch and the queue/ad-hoc mode
 * switch, renders the ambient gradient backdrop, and hands off to whichever
 * view is active. Queue is the default — a clinic doesn't process refills
 * one at a time, it processes a batch (15-25/day is realistic clinic
 * volume), and a single-request form doesn't demonstrate that at all. See
 * components/queue/QueueView.tsx and AdHocRequestView.tsx for the actual UI.
 */
export default function Home() {
  const [mode, setMode] = useState<"queue" | "adhoc">("queue");
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [loadingPatients, setLoadingPatients] = useState(true);
  const [patientsError, setPatientsError] = useState<string | null>(null);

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
        setPatients(body.patients ?? []);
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

  return (
    <div className="relative flex min-h-screen items-center justify-center p-4 sm:p-8">
      {/* Ambient gradient backdrop — Photon's actual two-color diagonal
          (coral → indigo). `fixed`, not `absolute` inside an
          `overflow-hidden` parent — see the comment this used to carry in
          the pre-queue version of this file for why that matters (it once
          clipped the content box itself whenever content grew taller than
          the viewport, with no way to scroll to the hidden part). */}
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

      {/* Both views stay mounted, toggled by visibility rather than a
          ternary — switching modes must not unmount the queue, or every
          "back to queue" click would re-trigger all 6 rows' Photon calls
          from scratch (real API cost, and a live demo shouldn't risk a
          fresh network round-trip every time you navigate). */}
      <div className={mode === "queue" ? "contents" : "hidden"}>
        <QueueView patients={patients} onNewRequest={() => setMode("adhoc")} />
      </div>
      <div className={mode === "adhoc" ? "contents" : "hidden"}>
        <AdHocRequestView
          patients={patients}
          loadingPatients={loadingPatients}
          patientsError={patientsError}
          onBackToQueue={() => setMode("queue")}
        />
      </div>
    </div>
  );
}
