"use client";

import { motion } from "motion/react";
import type { ChatItem } from "@/lib/chat/types";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

const SPRING = { type: "spring" as const, bounce: 0, duration: 0.35 };

/**
 * The raw technical trace line — debug-panel only now (see FriendlyStepLine
 * for the clinician-facing, short-label counterpart in the main chat). No
 * icons here: status is legible from color/text alone, and this panel is a
 * log, not an interactive checklist. No Undo button either — that's a real
 * user action and belongs on the clinician-facing side, not the debug one.
 */
export function ToolCallLine({
  item,
  index = 0,
}: {
  item: ToolItem;
  onUndo?: (id: string) => void;
  index?: number;
}) {
  const endpoint =
    item.api &&
    `${typeof item.statusCode === "number" ? item.statusCode : "ERR"} · ${item.api}`;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay: index * 0.07 }}
      className="flex flex-col gap-1 py-2 font-mono text-[0.6875rem] leading-snug first:pt-0"
    >
      <span
        className={
          item.status === "failed"
            ? "text-warning"
            : item.status === "running"
              ? "text-foreground/50"
              : "text-foreground/60"
        }
      >
        {item.label}
        {item.summary ? <span className="text-foreground/35">{" · " + item.summary}</span> : null}
      </span>
      {endpoint && <span className="font-semibold text-navy/80">{endpoint}</span>}
    </motion.div>
  );
}
