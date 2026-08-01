import type { ChatItem } from "@/lib/chat/types";

type ToolItem = Extract<ChatItem, { kind: "tool" }>;

/**
 * Short, plain-language label per step — the clinician-facing counterpart to
 * the raw technical trace (see DebugTracePanel / ToolCallLine). One constant
 * label per step regardless of running vs. ok (the icon carries that
 * distinction, see FriendlyStepLine's StepIcon); only a failure swaps the
 * text, since that's the one state the clinician actually needs read
 * differently ("we're stuck", not just "still going").
 */
const SHORT_STEP_LABELS: Record<string, { progress: string; failed: string }> = {
  "Look up patient record": {
    progress: "Looking up patient record",
    failed: "Couldn't find patient record",
  },
  "Match medication in Photon catalog": {
    progress: "Matching medication",
    failed: "Couldn't match medication",
  },
  "Review medication history": {
    progress: "Reviewing medication history",
    failed: "Couldn't review medication history",
  },
  "Check allergy history": {
    progress: "Checking allergies",
    failed: "Couldn't check allergies",
  },
  "Run interaction & allergy screen": {
    progress: "Checking drug interactions",
    failed: "Interaction check unavailable — flagged for your review",
  },
  "Compute refill eligibility": {
    progress: "Checking refill eligibility",
    failed: "Couldn't check eligibility",
  },
};

/** Falls back to the item's own label unchanged for steps outside the fixed
 *  triage set (e.g. "Sent to pharmacy" / "Simulated send" from the confirm
 *  step) — those are already short and correctly tensed. */
export function shortStepLabel(item: Pick<ToolItem, "label" | "status">): string {
  const entry = SHORT_STEP_LABELS[item.label];
  if (!entry) return item.label;
  return item.status === "failed" ? entry.failed : entry.progress;
}
