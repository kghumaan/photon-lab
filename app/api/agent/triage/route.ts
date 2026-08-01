import type { NextRequest } from "next/server";

import { runTriage } from "@/lib/agent/triage";
import type { AgentStreamEvent } from "@/lib/chat/types";

export const runtime = "nodejs";

/**
 * POST /api/agent/triage
 * Body: { patientId: string, medicationName: string, requestNote?: string }
 *
 * Runs the refill-triage agent loop (lib/agent/triage.ts) and streams
 * AgentStreamEvent objects as SSE (`data: {...}\n\n`), one per check as it
 * completes, ending on either an early bail-out (patient not found — the
 * loop itself sends `done`) or a `confirmation_required` event. Uses Next's
 * Route Handler streaming (a plain Web ReadableStream) rather than a
 * streaming helper library, per this app's dependency footprint.
 */
export async function POST(request: NextRequest) {
  let body: { patientId?: string; medicationName?: string; requestNote?: string };
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400);
  }

  const patientId = body.patientId?.trim();
  const medicationName = body.medicationName?.trim();
  if (!patientId || !medicationName) {
    return jsonError("Missing patientId or medicationName", 400);
  }
  const requestNote = body.requestNote?.trim() || undefined;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: AgentStreamEvent) => {
        if (closed) return;
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        await runTriage({ patientId, medicationName, requestNote }, send);
      } catch (error) {
        // The loop is written to catch and gracefully degrade every step
        // it knows about (see lib/agent/triage.ts) and always end with a
        // `done` event itself — reaching here means something genuinely
        // unexpected escaped it. AgentStreamEvent has no dedicated error
        // variant (see lib/chat/types.ts), so this surfaces as a failed
        // tool line, which the UI already knows how to render in red,
        // rather than crashing the stream with no signal to the client.
        console.error("[agent/triage] unhandled failure:", error);
        send({
          type: "tool_call",
          id: "triage-fatal",
          label: "Triage",
          status: "failed",
          summary: error instanceof Error ? error.message : "Unexpected error",
        });
        send({ type: "done" });
      } finally {
        closed = true;
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

function jsonError(message: string, status: number) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "content-type": "application/json" },
  });
}
