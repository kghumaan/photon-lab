"use client";

import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, Loader2, Pill, TriangleAlert } from "lucide-react";
import type { ChatItem } from "@/lib/chat/types";
import { shortStepLabel } from "./friendlyStatus";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

const SPRING = { type: "spring" as const, bounce: 0, duration: 0.35 };

function isMedicationStep(label: string): boolean {
  return /medication/i.test(label);
}

function StepIcon({ status, label }: { status: ToolItem["status"]; label: string }) {
  return (
    <span className="relative inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
      <AnimatePresence initial={false} mode="wait">
        {status === "running" ? (
          <motion.span
            key="running"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={SPRING}
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground/40" aria-hidden />
          </motion.span>
        ) : status === "ok" ? (
          <motion.span
            key="ok"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={SPRING}
          >
            {isMedicationStep(label) ? (
              <Pill className="h-3.5 w-3.5 text-navy" aria-hidden />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 text-navy" aria-hidden />
            )}
          </motion.span>
        ) : (
          <motion.span
            key="failed"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={SPRING}
          >
            <TriangleAlert className="h-3.5 w-3.5 text-warning" aria-hidden />
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/**
 * The clinician-facing counterpart to ToolCallLine (which is now debug-panel
 * only): short label, icon, no summary/api/status-code noise. Lives inline
 * in the main chat transcript, accumulating like a checklist - this is what
 * was there before the technical trace moved to its own side panel, just
 * with plain-language text instead of raw step names.
 */
export function FriendlyStepLine({
  item,
  onUndo,
  index = 0,
}: {
  item: ToolItem;
  onUndo?: (id: string) => void;
  index?: number;
}) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay: index * 0.07 }}
      className="flex items-center gap-1.5 py-0.5 text-[0.8125rem]"
    >
      <StepIcon status={item.status} label={item.label} />
      <span className={item.status === "failed" ? "text-warning" : "text-foreground/65"}>
        {shortStepLabel(item)}
      </span>
      {item.undoable && item.status === "ok" && (
        <button
          type="button"
          onClick={() => onUndo?.(item.id)}
          className="ml-0.5 cursor-pointer rounded-photon px-1.5 py-0.5 text-[0.75rem] font-medium text-navy underline decoration-cyan decoration-2 underline-offset-2 transition-colors hover:bg-cyan/10 active:scale-[0.97]"
          style={{ transitionDuration: "100ms" }}
        >
          Undo
        </button>
      )}
    </motion.div>
  );
}
