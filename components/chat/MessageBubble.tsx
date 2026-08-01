"use client";

import { motion } from "motion/react";
import type { ChatItem } from "@/lib/chat/types";

type MessageItem = Extract<ChatItem, { kind: "message" }>;

export function MessageBubble({ item }: { item: MessageItem }) {
  const isUser = item.role === "user";

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", bounce: 0, duration: 0.4 }}
      className={`flex w-full ${isUser ? "justify-end" : "justify-start"}`}
    >
      {isUser ? (
        <div
          className="max-w-[85%] rounded-photon bg-navy px-4 py-2.5 text-[0.9375rem] leading-relaxed text-white shadow-sm"
          style={{ letterSpacing: "-0.006em" }}
        >
          <p className="whitespace-pre-wrap break-words">{item.text}</p>
        </div>
      ) : (
        <div className="max-w-[85%] px-0.5 py-0.5">
          <p
            className="whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-foreground"
            style={{ letterSpacing: "-0.006em" }}
          >
            {item.text}
          </p>
        </div>
      )}
    </motion.div>
  );
}
