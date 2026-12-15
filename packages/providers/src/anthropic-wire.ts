// Anthropic Messages API tool wire helpers (Design §8.1).

import type { ChatMessage } from "./provider.js";
import { chatContentToText } from "./provider.js";
import type { CompletionToolDef } from "./provider.js";

export function toolsToAnthropicWire(
  tools: ReadonlyArray<CompletionToolDef>,
): Array<{ name: string; description: string; input_schema: Record<string, unknown> }> {
  return tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    input_schema: t.parameters ?? { type: "object", additionalProperties: true },
  }));
}

export function isAnthropicToolsWireRejection(status: number, detail: string): boolean {
  if (status < 400 || status >= 500) return false;
  const d = detail.toLowerCase();
  return (
    /\btools\b/.test(d) ||
    /tool_use/.test(d) ||
    /input_schema/.test(d) ||
    (/not supported/.test(d) && /tool/.test(d))
  );
}

/** Simple ChatMessage[] → Anthropic Messages wire (no assistant tool_use history). */
export function chatMessagesToAnthropic(messages: ReadonlyArray<ChatMessage>): {
  system?: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
} {
  const sysLines: string[] = [];
  const out: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (const m of messages) {
    const text = chatContentToText(m.content);
    if (!text.trim()) continue;
    if (m.role === "system") sysLines.push(text.trim());
    else if (m.role === "assistant") out.push({ role: "assistant", content: text });
    else if (m.role === "tool") out.push({ role: "user", content: text });
    else out.push({ role: "user", content: text });
  }
  const system = sysLines.length > 0 ? sysLines.join("\n\n") : undefined;
  return { ...(system ? { system } : {}), messages: out };
}