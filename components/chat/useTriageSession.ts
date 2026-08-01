"use client";

import { useCallback, useState } from "react";
import type { AgentStreamEvent, ChatItem } from "@/lib/chat/types";

/**
 * Client-side controller for one refill-triage session: starts a triage run
 * against app/api/agent/triage/route.ts, consumes its SSE stream into a
 * ChatItem[] the presentational components in components/chat/*.tsx already
 * know how to render, and wires Confirm/Decline/Undo to
 * app/api/agent/confirm/route.ts and app/api/agent/undo/route.ts.
 *
 * Uses a plain fetch + manual `data: ...\n\n` parsing rather than
 * `EventSource`, since EventSource can only issue GET requests and the
 * triage route needs a POST body (patientId/medicationName/requestNote).
 */

interface ConfirmSendResult {
  sent: boolean;
  simulated: boolean;
  reason?: string;
  prescriptionId?: string;
  state?: string;
  statusCode?: number;
}

interface ConfirmSuccessBody {
  actionId: string;
  resolution: "confirm" | "decline";
  status: "confirmed" | "declined";
  send?: ConfirmSendResult;
  patientMessageDraft?: string;
  patientName?: string;
}

let idCounter = 0;
/** Ids for items this hook creates locally (user messages, the post-confirm
 *  send outcome) rather than ones the server assigned, kept obviously
 *  distinct from server-assigned ids (which are UUIDs or `${runId}:step`
 *  strings) so the two id spaces never collide. */
function localId(prefix: string): string {
  idCounter += 1;
  return `local-${prefix}-${Date.now()}-${idCounter}`;
}

export interface StartTriageParams {
  patientId: string;
  patientName: string;
  medicationName: string;
  requestNote?: string;
}

export function useTriageSession() {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [isRunning, setIsRunning] = useState(false);

  const appendMessage = useCallback((role: "user" | "assistant", text: string) => {
    setItems((prev) => [...prev, { kind: "message", id: localId("msg"), role, text }]);
  }, []);

  const applyStreamEvent = useCallback((event: AgentStreamEvent) => {
    if (event.type === "done") return;

    setItems((prev) => {
      const index = prev.findIndex((item) => item.id === event.id);
      const existing = index === -1 ? undefined : prev[index];

      let nextItem: ChatItem;
      if (event.type === "message_delta") {
        nextItem =
          existing && existing.kind === "message"
            ? { ...existing, text: existing.text + event.textDelta }
            : { kind: "message", id: event.id, role: "assistant", text: event.textDelta };
      } else if (event.type === "tool_call") {
        nextItem = {
          kind: "tool",
          id: event.id,
          label: event.label,
          status: event.status,
          summary: event.summary,
          undoable: event.undoable,
          api: event.api,
          statusCode: event.statusCode,
        };
      } else if (event.type === "confirmation_required") {
        nextItem = {
          kind: "confirm",
          id: event.id,
          label: event.label,
          reason: event.reason,
          riskLevel: event.riskLevel,
          fields: event.fields,
          status: "pending",
        };
      } else {
        // Exhaustiveness fallback: "done" is handled by the early return
        // above, so this is unreachable, but keeps this function total
        // regardless of how far TS's narrowing follows `event` into this
        // closure.
        return prev;
      }

      if (index === -1) return [...prev, nextItem];
      const next = prev.slice();
      next[index] = nextItem;
      return next;
    });
  }, []);

  const startTriage = useCallback(
    async ({ patientId, patientName, medicationName, requestNote }: StartTriageParams) => {
      setIsRunning(true);
      appendMessage(
        "user",
        `Refill request for ${patientName}: ${medicationName}${requestNote ? ` ("${requestNote}")` : ""}`
      );

      try {
        const response = await fetch("/api/agent/triage", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ patientId, medicationName, requestNote }),
        });

        if (!response.ok || !response.body) {
          const body = await response.json().catch(() => null);
          throw new Error(
            (body && typeof body.error === "string" && body.error) || `Triage request failed (HTTP ${response.status}).`
          );
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let separatorIndex = buffer.indexOf("\n\n");
          while (separatorIndex !== -1) {
            const rawEvent = buffer.slice(0, separatorIndex);
            buffer = buffer.slice(separatorIndex + 2);
            const dataLine = rawEvent.split("\n").find((line) => line.startsWith("data:"));
            if (dataLine) {
              const json = dataLine.slice(5).trim();
              if (json) {
                try {
                  applyStreamEvent(JSON.parse(json) as AgentStreamEvent);
                } catch (parseError) {
                  console.error("[useTriageSession] failed to parse SSE event:", parseError, json);
                }
              }
            }
            separatorIndex = buffer.indexOf("\n\n");
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Something went wrong while triaging this request.";
        appendMessage("assistant", `Something went wrong: ${message}`);
      } finally {
        setIsRunning(false);
      }
    },
    [appendMessage, applyStreamEvent]
  );

  const resolveConfirm = useCallback(
    async (id: string, action: "confirm" | "decline" | "reopen") => {
      if (action === "reopen") {
        // Deliberately does NOT flip the item to "resolving" first — that
        // status drives ConfirmCard's `resolved` check, and flipping it
        // early would swap back to the pending-card branch before we have
        // the real label/reason/fields to show, flashing a stale card.
        // ConfirmCard's own local "reopening" state handles the button
        // feedback instead.
        try {
          const response = await fetch("/api/agent/confirm", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ actionId: id, resolution: "reopen" }),
          });
          const body = await response.json();
          if (!response.ok) {
            throw new Error((typeof body?.error === "string" && body.error) || `Undo failed (HTTP ${response.status}).`);
          }
          setItems((prev) =>
            prev.map((item) =>
              item.kind === "confirm" && item.id === id
                ? {
                    kind: "confirm",
                    id,
                    label: body.label,
                    reason: body.reason,
                    riskLevel: body.riskLevel,
                    fields: body.fields,
                    status: "pending",
                  }
                : item
            )
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : "Could not undo this decline.";
          appendMessage("assistant", `Couldn't bring that request back: ${message}`);
        }
        return;
      }

      setItems((prev) =>
        prev.map((item) => (item.kind === "confirm" && item.id === id ? { ...item, status: "resolving" } : item))
      );

      try {
        const response = await fetch("/api/agent/confirm", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ actionId: id, resolution: action }),
        });
        const body = await response.json();
        if (!response.ok) {
          throw new Error((typeof body?.error === "string" && body.error) || `Confirm request failed (HTTP ${response.status}).`);
        }
        const result = body as ConfirmSuccessBody;

        setItems((prev) =>
          prev.map((item) => (item.kind === "confirm" && item.id === id ? { ...item, status: result.status } : item))
        );

        // Per the contract: a confirm never gets to silently claim a real
        // send happened when it didn't. Photon's M2M sandbox token can only
        // screen/read, not write prescriptions, so createPrescription is
        // expected to come back as a documented simulated send. Surface
        // that honestly rather than a generic "Confirmed" checkmark.
        if (result.status === "confirmed" && result.send) {
          const { send } = result;
          setItems((prev) => [
            ...prev,
            {
              kind: "tool",
              id: localId("send"),
              label: send.sent ? "Sent to pharmacy" : "Simulated send",
              status: "ok",
              summary: send.sent
                ? `Prescription ${send.prescriptionId ?? "?"} (${send.state ?? "unknown state"})`
                : send.reason ??
                  "Photon requires a provider-authenticated session to write prescriptions (M2M sandbox limitation).",
              api: "api.neutron.health/graphql (CreatePrescription)",
              statusCode: send.statusCode,
            },
          ]);

          if (result.patientMessageDraft) {
            // Rendered as a phone/SMS mockup (see PatientPreviewCard), not a
            // plain chat line — explicitly labeled a preview there too:
            // this app has no real patient-messaging channel (Photon
            // doesn't provide one), so nothing was actually sent, same
            // "never claim something that didn't happen" rule as the
            // simulated-send state above.
            setItems((prev) => [
              ...prev,
              {
                kind: "patient_preview",
                id: localId("patient-preview"),
                patientName: result.patientName ?? "the patient",
                text: result.patientMessageDraft as string,
              },
            ]);
          }
        }
      } catch (error) {
        setItems((prev) =>
          prev.map((item) => (item.kind === "confirm" && item.id === id ? { ...item, status: "pending" } : item))
        );
        const message = error instanceof Error ? error.message : "Could not resolve this request.";
        appendMessage("assistant", `Something went wrong resolving this request: ${message}`);
      }
    },
    [appendMessage]
  );

  const undoDraftNote = useCallback(
    async (id: string) => {
      setItems((prev) =>
        prev.map((item) => (item.kind === "tool" && item.id === id ? { ...item, status: "running" } : item))
      );

      try {
        const response = await fetch("/api/agent/undo", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ id }),
        });
        const body = await response.json();
        if (!response.ok) {
          throw new Error((typeof body?.error === "string" && body.error) || `Undo failed (HTTP ${response.status}).`);
        }

        setItems((prev) =>
          prev.map((item) =>
            item.kind === "tool" && item.id === id
              ? {
                  ...item,
                  status: "ok",
                  undoable: false,
                  summary: item.summary ? `${item.summary} (undone)` : "Undone",
                }
              : item
          )
        );
      } catch (error) {
        setItems((prev) =>
          prev.map((item) => (item.kind === "tool" && item.id === id ? { ...item, status: "ok" } : item))
        );
        const message = error instanceof Error ? error.message : "Could not undo this action.";
        appendMessage("assistant", `Couldn't undo: ${message}`);
      }
    },
    [appendMessage]
  );

  const reset = useCallback(() => {
    setItems([]);
    setIsRunning(false);
  }, []);

  return { items, isRunning, startTriage, resolveConfirm, undoDraftNote, reset };
}
