// OpenAI-compatible local/cloud adapter (Design §8.1).

import type {
  CompletionRequest,
  CompletionResult,
  CompletionToolCall,
  ModelProvider,
  ProviderSecretStore,
} from "./provider.js";
import {
  chatMessagesToOpenAI,
  readOpenAIToolCallNameArgs,
  toolsToOpenAIWire,
} from "./openai-wire.js";
import { joinProviderUrl } from "./url.js";

export interface OpenAICompatOptions {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  secrets: ProviderSecretStore;
  /** Injected fetch for tests. */
  fetchImpl?: typeof fetch;
  kind?: "openai-compat" | "cloud";
}

/** Server/model rejected tools on the wire — retry text-only and use fence fallback upstream. */
export function isOpenAIToolsWireRejection(status: number, detail: string): boolean {
  if (status < 400 || status >= 500) return false;
  const d = detail.toLowerCase();
  return (
    /\btools\b/.test(d) ||
    /tool_choice/.test(d) ||
    /tool_calls/.test(d) ||
    /function_call/.test(d) ||
    /unknown.*\btools\b/.test(d) ||
    (/not supported/.test(d) && /tool/.test(d))
  );
}

type OpenAIChatResponseBody = {
  model?: string;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id: string;
        type?: "function";
        function?: { name: string; arguments: string };
        name?: string;
        arguments?: string;
      }>;
    };
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

function parseToolCallsFromBody(body: OpenAIChatResponseBody): CompletionToolCall[] {
  const raw = body.choices?.[0]?.message?.tool_calls;
  if (!raw?.length) return [];
  const out: CompletionToolCall[] = [];
  for (const tc of raw) {
    const { name, arguments: rawArgs } = readOpenAIToolCallNameArgs(tc);
    if (!name?.trim()) continue;
    const id = tc.id?.trim() || `call_${out.length + 1}`;
    let args: Record<string, unknown> | string = {};
    if (rawArgs !== undefined && rawArgs !== "") {
      try {
        const parsed = JSON.parse(rawArgs) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        } else {
          args = rawArgs;
        }
      } catch {
        args = rawArgs;
      }
    }
    out.push({ id, name: name.trim(), args });
  }
  return out;
}

export function createOpenAICompatProvider(opts: OpenAICompatOptions): ModelProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const kind = opts.kind ?? "openai-compat";
  return {
    id: opts.id,
    kind,
    label: opts.label,
    describe() {
      return {
        id: opts.id,
        kind,
        label: opts.label,
        hasSecret: opts.secrets.get(opts.id) !== undefined,
      };
    },
    async complete(req: CompletionRequest): Promise<CompletionResult> {
      const model = req.model ?? opts.defaultModel;
      const secret = opts.secrets.get(opts.id);
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (secret) headers.authorization = `Bearer ${secret}`;

      const wireMessages =
        req.openaiMessages && req.openaiMessages.length > 0
          ? req.openaiMessages
          : chatMessagesToOpenAI(req.messages);
      const bodyRecord: Record<string, unknown> = {
        model,
        messages: wireMessages,
        max_tokens: req.maxTokens ?? 1024,
      };
      if (req.tools && req.tools.length > 0) {
        bodyRecord.tools = toolsToOpenAIWire(req.tools);
        bodyRecord.tool_choice = "auto";
      }

      const url = joinProviderUrl(opts.baseUrl, "/v1/chat/completions");
      const post = async (body: Record<string, unknown>) => {
        const init: RequestInit = {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        };
        if (req.signal !== undefined) init.signal = req.signal;
        return fetchImpl(url, init);
      };

      let res = await post(bodyRecord);
      if (!res.ok && req.tools && req.tools.length > 0) {
        const detail = await res.text().catch(() => "");
        if (isOpenAIToolsWireRejection(res.status, detail)) {
          const { tools: _t, tool_choice: _c, ...rest } = bodyRecord;
          res = await post(rest);
        } else {
          throw new Error(
            `provider ${opts.id} HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
          );
        }
      } else if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(
          `provider ${opts.id} HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        );
      }
      const body = (await res.json()) as OpenAIChatResponseBody;
      const resolvedModel = body.model ?? model;
      const text = body.choices?.[0]?.message?.content ?? "";
      const toolCalls = parseToolCallsFromBody(body);
      const result: CompletionResult = {
        text: text ?? "",
        model: resolvedModel,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
      };
      if (body.usage) {
        result.usage = {
          promptTokens: body.usage.prompt_tokens ?? 0,
          completionTokens: body.usage.completion_tokens ?? 0,
        };
      }
      return result;
    },
  };
}