"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { ChatItem } from "@/lib/chat/types";

type ConfirmItem = Extract<ChatItem, { kind: "confirm" }>;

const SPRING = { type: "spring" as const, bounce: 0, duration: 0.4 };

function ReviewIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4 shrink-0" aria-hidden>
      <path
        d="M8.68 3.36c.57-.99 2.07-.99 2.64 0l6.5 11.26c.57.98-.14 2.21-1.32 2.21H3.5c-1.18 0-1.89-1.23-1.32-2.21l6.5-11.26Z"
        fill="var(--color-warning)"
        fillOpacity="0.16"
        stroke="var(--color-warning)"
        strokeWidth="1.3"
      />
      <path
        d="M10 7.75v3.1"
        stroke="var(--color-warning)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="10" cy="13.4" r="0.9" fill="var(--color-warning)" />
    </svg>
  );
}

function RoutineDot() {
  return (
    <span
      className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground/35"
      aria-hidden
    />
  );
}

function RiskBadge({ riskLevel }: { riskLevel: ConfirmItem["riskLevel"] }) {
  if (riskLevel === "review") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/30 bg-warning/10 px-2.5 py-1 text-[0.6875rem] font-semibold uppercase text-warning">
        <ReviewIcon />
        <span style={{ letterSpacing: "0.07em" }}>Needs your review</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-1 text-[0.6875rem] font-medium uppercase text-foreground/45">
      <RoutineDot />
      <span style={{ letterSpacing: "0.07em" }}>Routine</span>
    </span>
  );
}

function ResolvedLine({
  item,
  onReopen,
}: {
  item: ConfirmItem;
  onReopen: () => void;
}) {
  const confirmed = item.status === "confirmed";
  const [reopening, setReopening] = useState(false);

  return (
    <motion.div
      layout
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={SPRING}
      className="flex items-center gap-2 py-0.5 text-[0.8125rem]"
    >
      <span
        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
          confirmed ? "bg-navy/10" : "bg-foreground/10"
        }`}
      >
        {confirmed ? (
          <svg viewBox="0 0 16 16" fill="none" className="h-3 w-3">
            <path
              d="M4 8.2l2.4 2.4 5.2-5.2"
              stroke="var(--color-navy)"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" fill="none" className="h-3 w-3">
            <path
              d="M4.5 4.5l7 7M11.5 4.5l-7 7"
              stroke="currentColor"
              className="text-foreground/45"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
        )}
      </span>
      <span className={confirmed ? "text-foreground/70" : "text-foreground/45 line-through"}>
        {item.label}
      </span>
      <span className="text-foreground/40">{confirmed ? "Confirmed" : "Declined"}</span>
      {/* Undo only ever offered on a decline — a confirm may have written a
          real (or documented-simulated) prescription in Photon, a final
          outcome this app never lets you undo. A decline never touched
          Photon at all, so bringing the card back is always safe. */}
      {!confirmed && (
        <button
          type="button"
          disabled={reopening}
          onClick={() => {
            setReopening(true);
            onReopen();
          }}
          className="rounded-photon px-1.5 py-0.5 text-[0.8125rem] font-medium text-navy underline decoration-cyan decoration-2 underline-offset-2 transition-colors hover:bg-cyan/10 active:scale-[0.97] disabled:opacity-60"
          style={{ transitionDuration: "100ms" }}
        >
          {reopening ? "Undoing…" : "Undo"}
        </button>
      )}
    </motion.div>
  );
}

export function ConfirmCard({
  item,
  onResolve,
}: {
  item: ConfirmItem;
  onResolve: (id: string, action: "confirm" | "decline" | "reopen") => void;
}) {
  const isReview = item.riskLevel === "review";
  const busy = item.status === "resolving";
  const resolved = item.status === "confirmed" || item.status === "declined";

  return (
    <motion.div layout transition={SPRING} className="w-full">
      <AnimatePresence mode="wait" initial={false}>
        {resolved ? (
          <motion.div
            key="resolved"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={SPRING}
          >
            <ResolvedLine item={item} onReopen={() => onResolve(item.id, "reopen")} />
          </motion.div>
        ) : (
          <motion.div
            key="pending"
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={SPRING}
            className={`w-full max-w-[30rem] rounded-photon border bg-surface p-4 shadow-sm ${
              isReview ? "border-warning/30" : "border-border"
            }`}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <RiskBadge riskLevel={item.riskLevel} />
            </div>

            <h3
              className="mb-2.5 text-[0.9375rem] font-semibold text-foreground"
              style={{ letterSpacing: "-0.01em" }}
            >
              {item.label}
            </h3>

            {/* This reason block is the trust-building moment: the agent explaining
                itself in the clinician's terms. It always outranks the field list
                visually, more so when the risk level demands real scrutiny. */}
            <div
              className={`mb-3 rounded-photon px-3 py-2.5 text-[0.8125rem] leading-relaxed ${
                isReview
                  ? "bg-warning/[0.07] text-foreground/85"
                  : "bg-surface-muted text-foreground/70"
              }`}
            >
              <span
                className={`mr-1 font-semibold ${isReview ? "text-warning" : "text-foreground/50"}`}
              >
                Why I&apos;m asking:
              </span>
              {item.reason}
            </div>

            {item.fields.length > 0 && (
              <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 border-t border-border pt-3">
                {item.fields.map((field, i) => (
                  <div key={i} className="contents">
                    <dt className="text-[0.75rem] text-foreground/45">{field.label}</dt>
                    <dd className="text-[0.8125rem] font-medium text-foreground/85">
                      {field.value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve(item.id, "confirm")}
                className="inline-flex items-center gap-1.5 rounded-photon bg-cyan px-3.5 py-1.5 text-[0.8125rem] font-semibold text-navy transition-transform active:scale-[0.97] disabled:opacity-60"
              >
                {busy && (
                  <span className="h-3 w-3 animate-spin rounded-full border-[1.5px] border-navy/30 border-t-navy" />
                )}
                Confirm
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => onResolve(item.id, "decline")}
                className="rounded-photon px-3.5 py-1.5 text-[0.8125rem] font-medium text-foreground/50 transition-colors hover:bg-surface-muted hover:text-foreground active:scale-[0.97] disabled:opacity-60"
              >
                Decline
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
