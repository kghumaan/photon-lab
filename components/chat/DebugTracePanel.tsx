"use client";

import { useEffect, useRef } from "react";
import { AnimatePresence } from "motion/react";
import type { ChatItem } from "@/lib/chat/types";
import { ToolCallLine } from "./ToolCallLine";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/**
 * The technical trace, in its own bounded box off to the side of the main
 * chat — not inline in the transcript. Same box treatment as the main chat
 * panel (rounded-2xl, border, shadow) so the two read as siblings, but a
 * quieter/smaller internal style (monospace, muted) makes clear this one is
 * "debug only": real technical detail for demo/trust purposes, not the
 * clinician-facing conversation.
 */
export function DebugTracePanel({ items }: { items: ToolItem[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [items.length]);

  return (
    <div className="flex max-h-[22rem] w-full max-w-xs flex-col self-start overflow-hidden rounded-2xl border border-border bg-surface-muted shadow-sm">
      <header className="shrink-0 border-b border-border bg-surface px-4 py-3">
        <p
          className="text-[0.6875rem] font-semibold uppercase text-foreground/50"
          style={{ letterSpacing: "0.06em" }}
        >
          Technical trace
        </p>
        <p className="mt-0.5 text-[0.6875rem] text-foreground/35">Debug only — not shown to the patient</p>
      </header>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
        {items.length === 0 ? (
          <p className="pt-2 text-[0.6875rem] leading-relaxed text-foreground/35">
            Technical steps (API calls, eligibility checks) will log here once a request is triaged.
          </p>
        ) : (
          <AnimatePresence initial={false}>
            <div className="flex flex-col divide-y divide-border">
              {items.map((item, i) => (
                <ToolCallLine key={item.id} item={item} index={i} />
              ))}
            </div>
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}
