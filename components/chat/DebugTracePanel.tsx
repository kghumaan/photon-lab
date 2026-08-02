"use client";

import { useEffect, useRef } from "react";
import { AnimatePresence } from "motion/react";
import { Terminal } from "lucide-react";
import type { ChatItem } from "@/lib/chat/types";
import { ToolCallLine } from "./ToolCallLine";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/**
 * The technical trace - embedded as the bottom section of ExplainerPanel
 * (see that component), not a standalone box of its own anymore. No outer
 * card chrome here (no rounded corners/shadow/own background) since the
 * parent card already provides that; this just fills whatever vertical
 * space the parent gives it, with a top border as the visual divider from
 * the "what is this" content above it. A quieter/smaller internal style
 * (monospace, muted) still marks it as "debug only": real technical detail
 * for demo/trust purposes, not the clinician-facing conversation.
 */
export function DebugTracePanel({ items }: { items: ToolItem[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const seenLengthRef = useRef(items.length);

  // This mounts fresh every time a different request's trace is shown (see
  // QueueRow's portal) - starts at the top (the first step) rather than
  // wherever scrollHeight happens to leave it, same reasoning as ChatPanel's
  // scroll-to-top-on-open.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
  }, []);

  // Still auto-follows while a request is actively streaming: only scroll
  // to bottom when the item count grows after that initial mount.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && items.length > seenLengthRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
    seenLengthRef.current = items.length;
  }, [items.length]);

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-border">
      <header className="shrink-0 border-b border-border bg-surface px-4 py-3">
        <p
          className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase text-foreground/50"
          style={{ letterSpacing: "0.06em" }}
        >
          <Terminal className="h-3.5 w-3.5" aria-hidden />
          Technical trace
        </p>
        <p className="mt-0.5 text-[0.6875rem] text-foreground/35">Debug only - not shown to the end user</p>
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
