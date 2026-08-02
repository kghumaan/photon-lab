"use client";

import { useEffect, useState } from "react";
import { motion } from "motion/react";

import { AdHocRequestView } from "@/components/queue/AdHocRequestView";
import { QueueView } from "@/components/queue/QueueView";
import type { PatientOption } from "@/lib/chat/types";

/**
 * Thin shell: owns the shared patients fetch and the queue/ad-hoc mode
 * switch, renders the ambient gradient backdrop, and hands off to whichever
 * view is active. Queue is the default - a clinic doesn't process refills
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
      {/* Ambient gradient backdrop - Photon's actual two-color diagonal
          (coral → indigo). `fixed`, not `absolute` inside an
          `overflow-hidden` parent - see the comment this used to carry in
          the pre-queue version of this file for why that matters (it once
          clipped the content box itself whenever content grew taller than
          the viewport, with no way to scroll to the hidden part). */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden>
        {/* The actual diagonal - the two blurred blobs below add drifting
            texture on top, but on their own (two corner-anchored circles)
            they read as a vertical split down the middle at rest, not a
            diagonal, since a big-enough blur just fills its own corner's
            half of the screen. This base layer is what guarantees the
            diagonal read regardless of where the blobs happen to be. */}
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(135deg, #f2654a 0%, #fdf1ee 50%, #5b4fc4 100%)" }}
        />
        <div
          className="absolute -left-1/4 -top-1/4 h-[70vw] w-[70vw] rounded-full opacity-55 blur-[100px]"
          style={{ background: "#f2654a", animation: "photon-drift 26s ease-in-out infinite" }}
        />
        <div
          className="absolute -bottom-1/4 -right-1/4 h-[68vw] w-[68vw] rounded-full opacity-50 blur-[100px]"
          style={{ background: "#5b4fc4", animation: "photon-drift 30s ease-in-out infinite -14s" }}
        />
      </div>

      {/* Both views stay mounted always, stacked in the same grid cell and
          crossfaded rather than either unmounted or hard-swapped with a
          display toggle - switching modes must not unmount the queue, or
          every "back to queue" click would re-trigger all 6 rows' Photon
          calls from scratch (real API cost, and a live demo shouldn't risk
          a fresh network round-trip every time you navigate). A plain
          hidden/contents class swap made that switch instant/jarring;
          animating opacity needs both to stay actually rendered (not
          display:none) for the duration of the fade, hence the grid-stack
          instead. place-items-center keeps each view sized to its own
          content and centered, rather than stretched to fill the shared
          grid cell (grid items stretch by default). */}
      <div className="relative grid place-items-center">
        <motion.div
          animate={{ opacity: mode === "queue" ? 1 : 0 }}
          transition={{ duration: 0.3 }}
          style={{ pointerEvents: mode === "queue" ? "auto" : "none" }}
          className="[grid-area:1/1]"
          aria-hidden={mode !== "queue"}
        >
          <QueueView patients={patients} loadingPatients={loadingPatients} onNewRequest={() => setMode("adhoc")} />
        </motion.div>
        <motion.div
          animate={{ opacity: mode === "adhoc" ? 1 : 0 }}
          transition={{ duration: 0.3 }}
          style={{ pointerEvents: mode === "adhoc" ? "auto" : "none" }}
          className="[grid-area:1/1]"
          aria-hidden={mode !== "adhoc"}
        >
          <AdHocRequestView
            patients={patients}
            loadingPatients={loadingPatients}
            patientsError={patientsError}
            onBackToQueue={() => setMode("queue")}
          />
        </motion.div>
      </div>
    </div>
  );
}
