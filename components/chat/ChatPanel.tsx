"use client";

import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { ChatItem } from "@/lib/chat/types";
import { MessageBubble } from "./MessageBubble";
import { ConfirmCard } from "./ConfirmCard";
import { FriendlyStepLine } from "./FriendlyStepLine";
import { PatientPreviewCard } from "./PatientPreviewCard";

/**
 * Purely presentational. Renders the full item list, including "tool" items
 * - but tool items get the short, plain-language FriendlyStepLine treatment
 * (icon + short label, no summary/api/status-code), accumulating like a
 * checklist, not the raw technical trace. That verbose version lives in its
 * own DebugTracePanel off to the side (same items, rendered differently) -
 * this is the clinician-facing counterpart, not a filtered-down copy.
 * Consecutive tool items are grouped tightly (a running receipt) the same
 * way the debug panel's are. No data fetching, no SSE handling.
 */
function groupItems(items: ChatItem[]) {
  const groups: ChatItem[][] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (item.kind === "tool" && last?.[0]?.kind === "tool") {
      last.push(item);
    } else {
      groups.push([item]);
    }
  }
  return groups;
}

export function ChatPanel({
  items,
  onResolve,
  onUndo,
  className = "",
  hideConfirmReason = false,
}: {
  items: ChatItem[];
  onResolve?: (id: string, action: "confirm" | "decline" | "reopen") => void;
  onUndo?: (id: string) => void;
  className?: string;
  hideConfirmReason?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const seenLengthRef = useRef(items.length);

  // Opening a request that already finished triaging (the common case from
  // the queue) should read from the top, like reopening a document - not
  // drop you at the confirm card with the reasoning already scrolled past.
  // Runs once per mount only.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
  }, []);

  // Live streaming still auto-follows: only scroll to bottom when the item
  // count actually grows after that initial mount, not on the mount itself
  // (which would fight the scroll-to-top above).
  useEffect(() => {
    const el = scrollRef.current;
    if (el && items.length > seenLengthRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
    seenLengthRef.current = items.length;
  }, [items.length]);

  const groups = groupItems(items);

  return (
    <div
      ref={scrollRef}
      className={`flex-1 overflow-y-auto overscroll-contain ${className}`}
      style={{ scrollbarGutter: "stable" }}
    >
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 px-4 py-6">
        {items.length === 0 ? (
          <EmptyState />
        ) : (
          <AnimatePresence initial={false}>
            {groups.map((group) => {
              // Key off the first item's id only - groups grow in place as
              // new tool events arrive, and keying on every id in the group
              // would change the key (and force a remount/re-animate-burst)
              // every time a sibling was appended.
              const key = group[0].id;

              if (group[0].kind === "tool") {
                return (
                  <motion.div layout key={key} className="flex flex-col self-start">
                    {group.map((item, i) =>
                      item.kind === "tool" ? (
                        <FriendlyStepLine key={item.id} item={item} onUndo={onUndo} index={i} />
                      ) : null
                    )}
                  </motion.div>
                );
              }

              const item = group[0];
              return (
                <motion.div
                  layout
                  key={key}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: "spring", bounce: 0, duration: 0.35 }}
                  className={`flex ${
                    item.kind === "message" && item.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  {item.kind === "message" ? (
                    <MessageBubble item={item} />
                  ) : item.kind === "confirm" ? (
                    <ConfirmCard
                      item={item}
                      onResolve={onResolve ?? (() => {})}
                      hideReason={hideConfirmReason}
                    />
                  ) : item.kind === "patient_preview" ? (
                    <PatientPreviewCard item={item} />
                  ) : null}
                </motion.div>
              );
            })}
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
      className="flex flex-1 flex-col items-center justify-center gap-3 py-20 text-center"
    >
      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-3 py-1 text-[0.6875rem] font-medium uppercase text-foreground/40">
        <span className="h-1.5 w-1.5 rounded-full bg-cyan" />
        <span style={{ letterSpacing: "0.08em" }}>Waiting for a request</span>
      </span>
      <p className="max-w-xs text-[0.875rem] leading-relaxed text-foreground/45">
        Refill requests will triage here, with every step shown and anything
        that needs your judgment surfaced for review.
      </p>
    </motion.div>
  );
}
