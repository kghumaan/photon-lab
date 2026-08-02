"use client";

import { motion } from "motion/react";
import type { ChatItem } from "@/lib/chat/types";

type PatientPreviewItem = Extract<ChatItem, { kind: "patient_preview" }>;

/**
 * What the patient would see, styled as a small phone mockup (a deliberate
 * visual echo of Photon's own product screenshots: white card, black status
 * icon, message bubble) rather than another plain chat line - this is the
 * one place in the whole app that shows patient-side value directly instead
 * of just asserting it exists. Still explicitly labeled a preview: there's
 * no real patient-messaging channel wired up (Photon doesn't provide one),
 * so nothing here was actually sent - same "never claim something that
 * didn't happen" rule as the simulated-send state.
 */
export function PatientPreviewCard({ item }: { item: PatientPreviewItem }) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", bounce: 0.1, duration: 0.4 }}
      className="w-full max-w-[19rem]"
    >
      <p className="mb-1.5 text-[0.6875rem] font-medium uppercase text-foreground/40" style={{ letterSpacing: "0.06em" }}>
        What {item.patientName}
        {" "}
        would see &middot; preview only, not sent
      </p>
      <div className="overflow-hidden rounded-[1.25rem] border border-border bg-surface shadow-sm">
        <div className="flex items-center gap-2 border-b border-border px-3.5 py-2.5">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-navy">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan" />
          </span>
          <span className="text-[0.75rem] font-semibold text-navy">Care Team</span>
        </div>
        <div className="bg-surface-muted px-3.5 py-4">
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-cyan/15 px-3.5 py-2.5 text-[0.8125rem] leading-relaxed text-foreground/85">
            {item.text}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
