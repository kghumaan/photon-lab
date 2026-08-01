/**
 * Shared contract between the agent loop (server) and the chat UI (client).
 * Pattern adapted from the Phera planner's AgentChatPanel (../phera/components/agent/AgentChatPanel.tsx):
 * tool calls render as a status line with an optional undo, and anything the agent
 * shouldn't do unattended surfaces as a `confirm` card gating on explicit clinician action.
 */

export type ChatItem =
  | {
      kind: "message";
      id: string;
      role: "user" | "assistant";
      text: string;
    }
  | {
      kind: "tool";
      id: string;
      label: string;
      status: "running" | "ok" | "failed";
      summary?: string;
      /** True when a prior write (e.g. a queued refill note) can be reversed with one click. */
      undoable?: boolean;
      /** Which Photon operation this step actually hit, e.g. "api · GetPatient"
       *  or "clinical · PrescriptionScreen" — the debug trace's whole point is
       *  showing real technical detail, so this names the real domain +
       *  GraphQL operation, not a paraphrase. */
      api?: string;
      /** HTTP-style status for that call: 200 on success, the real status
       *  code when Photon's error response carried one (see
       *  PhotonGraphQLError.statusCode), undefined if the failure never got
       *  far enough to have one (e.g. a network error). */
      statusCode?: number;
    }
  | {
      kind: "confirm";
      id: string;
      /** What the agent wants to do, phrased for the clinician: "Send refill to CVS Pharmacy". */
      label: string;
      /** Why this needed a human: controlled substance, allergy flag, dose change, low confidence. */
      reason: string;
      riskLevel: "routine" | "review";
      fields: { label: string; value: string }[];
      status: "pending" | "resolving" | "confirmed" | "declined";
    }
  | {
      kind: "patient_preview";
      id: string;
      patientName: string;
      /** The drafted plain-language patient message (see
       *  lib/agent/patient-message.ts). Rendered as a phone/SMS mockup, not
       *  a plain chat bubble — this demo has no real messaging channel, so
       *  it's a preview of what a patient would see, not evidence anything
       *  was sent. Kept as its own ChatItem kind rather than a plain
       *  "message" so the UI can visually distinguish "drafted for the
       *  patient" from "said to the clinician". */
      text: string;
    };

/**
 * One seeded test patient plus their known medications, as returned by
 * GET /api/agent/patients for the demo picker (see app/page.tsx and
 * components/chat/useTriageSession.ts). Not part of the SSE stream itself,
 * but shared between that route and the client the same way the types above
 * are, so it lives here rather than being redeclared on both sides.
 */
export interface PatientOption {
  id: string;
  name: string;
  medications: string[];
}

/** Server -> client streaming events (SSE), mirroring Phera's confirmation_required pattern. */
export type AgentStreamEvent =
  | { type: "message_delta"; id: string; textDelta: string }
  | {
      type: "tool_call";
      id: string;
      label: string;
      status: "running" | "ok" | "failed";
      summary?: string;
      undoable?: boolean;
      api?: string;
      statusCode?: number;
    }
  | {
      type: "confirmation_required";
      id: string;
      label: string;
      reason: string;
      riskLevel: "routine" | "review";
      fields: { label: string; value: string }[];
    }
  | { type: "done" };
