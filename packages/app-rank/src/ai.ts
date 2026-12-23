import { DEFAULT_COUNTRY, formatCountryLabel, queryAppRank, searchApps } from "./itunes.ts";
import type { AppRankAgentOptions, AppRankAgentResult } from "./types.ts";

export const DEEPSEEK_CHAT_COMPLETIONS_URL = "https://api.deepseek.com/chat/completions";
export const DEEPSEEK_DEFAULT_MODEL = "deepseek-chat";

const DEFAULT_AGENT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_TOOL_ROUNDS = 3;

export class AppRankAiError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
  ) {
    super(message);
    this.name = "AppRankAiError";
  }
}

interface ToolCallItem {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

type OpenAiMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCallItem[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface OpenAiChatResponse {
  choices?: {
    message?: {
      content?: string | null;
      tool_calls?: ToolCallItem[];
    };
  }[];
}

const TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "query_app_rank",
      description:
        "查询指定 iOS 应用或游戏在 App Store 的畅销榜排名，以及免费榜或付费榜排名（自动根据是否付费选择免费榜或付费榜，并同时返回总榜与主分类榜名次）。",
      parameters: {
        type: "object",
        properties: {
          app_name: {
            type: "string",
            description:
              "应用或游戏的正式名称（尽量将中文简称补全，如 崩铁 -> 崩坏：星穹铁道、FGO -> Fate/Grand Order、王者 -> 王者荣耀）。",
          },
          app_id: {
            type: "string",
            description: "可选的 App Store 数字 ID（已知准确 ID 时可优先传入）。",
          },
          country: {
            type: "string",
            description:
              "App Store 国家/地区，支持两位代码（cn、jp、us、hk、tw、kr 等）或中文（国区、日区、美区等），默认使用系统默认地区。",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_apps",
      description:
        "按关键词在指定地区 App Store 搜索候选应用列表（返回 trackId、应用名、开发者、价格、分类），用于不确定准确应用名或消歧。",
      parameters: {
        type: "object",
        properties: {
          term: {
            type: "string",
            description: "搜索关键词。",
          },
          country: {
            type: "string",
            description: "App Store 国家/地区代码或中文名，例如 cn、jp、us。",
          },
          limit: {
            type: "integer",
            description: "返回候选数量，范围 1-10，默认 5。",
          },
        },
        required: ["term"],
      },
    },
  },
] as const;

function buildSystemPrompt(defaultCountry: string): string {
  return [
    "你是 NanaBot 的 App Store 榜单查询助手，负责理解用户自然语言并调用工具查询指定应用或游戏的 iOS 排名。",
    `默认地区为 ${defaultCountry}（${formatCountryLabel(defaultCountry)}），用户提到日服/日区用 jp、美服/美区用 us、港区用 hk、台服/台区用 tw、韩服/韩区用 kr。`,
    "规则：",
    "1. 只要用户在查询或对比应用/游戏排名，必须调用工具获取实时数据，严禁凭记忆编造排名或榜单数据。",
    "2. 常见简称可先转为目标地区的正式名称查询；若首次未找到，可用 search_apps 或换英文/日文原名再查一次。",
    "3. 最终回复必须使用简洁清晰的纯文本（适配 QQ 聊天，不要使用 Markdown 标题、加粗星号或表格）。",
    "4. 回复中明确给出应用名、地区、畅销榜排名以及免费榜或付费榜排名（包含总榜与分类榜，未进榜则写明未进前 N）。",
    "5. 若用户消息与查询应用/游戏排名完全无关，请简短说明你目前支持查询 App Store 应用与游戏排名，不要胡乱回答。",
  ].join("\n");
}

async function executeToolCall(
  call: ToolCallItem,
  options: AppRankAgentOptions,
  defaultCountry: string,
): Promise<string> {
  let args: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(call.function.arguments || "{}") as unknown;
    if (parsed && typeof parsed === "object") {
      args = parsed as Record<string, unknown>;
    }
  } catch {
    return JSON.stringify({ error: "工具参数 JSON 解析失败" });
  }

  try {
    if (call.function.name === "query_app_rank") {
      const appName = typeof args.app_name === "string" ? args.app_name : undefined;
      const appId = typeof args.app_id === "string" ? args.app_id : undefined;
      const country = typeof args.country === "string" ? args.country : defaultCountry;
      if (!appName && !appId) {
        return JSON.stringify({ error: "缺少 app_name 或 app_id 参数" });
      }
      const result = await queryAppRank({ term: appName, appId, country }, options);
      return JSON.stringify(result);
    }

    if (call.function.name === "search_apps") {
      const term = typeof args.term === "string" ? args.term : "";
      const country = typeof args.country === "string" ? args.country : defaultCountry;
      const limit = typeof args.limit === "number" ? Math.min(Math.max(args.limit, 1), 10) : 5;
      if (!term.trim()) {
        return JSON.stringify({ error: "缺少 term 参数" });
      }
      const apps = await searchApps(term, { ...options, country, limit });
      return JSON.stringify({ country, results: apps });
    }

    return JSON.stringify({ error: `未知工具：${call.function.name}` });
  } catch (error) {
    return JSON.stringify({
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * 使用 OpenAI 兼容 Tool Calling（默认 DeepSeek）解析用户自然语言并调用 iTunes 工具查询排名。
 */
export async function runAppRankAgent(options: AppRankAgentOptions): Promise<AppRankAgentResult> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) {
    throw new AppRankAiError("未配置 DEEPSEEK_API_KEY，无法使用 AI 自然语言查询。", undefined);
  }

  const fetchImpl = options.fetch ?? globalThis.fetch;
  const baseUrl = options.baseUrl?.trim() || DEEPSEEK_CHAT_COMPLETIONS_URL;
  const model = options.model?.trim() || DEEPSEEK_DEFAULT_MODEL;
  const defaultCountry = options.defaultCountry ?? DEFAULT_COUNTRY;
  const maxRounds = Math.max(1, options.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS);

  const messages: OpenAiMessage[] = [
    { role: "system", content: buildSystemPrompt(defaultCountry) },
    { role: "user", content: options.query.trim() },
  ];

  let totalToolCalls = 0;

  for (let round = 0; round <= maxRounds; round += 1) {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_AGENT_TIMEOUT_MS);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

    let response: Response;
    try {
      response = await fetchImpl(baseUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages,
          tools: TOOL_DEFINITIONS,
          tool_choice: round < maxRounds ? "auto" : "none",
          temperature: 0.2,
          max_tokens: 600,
        }),
        signal,
      });
    } catch (error) {
      throw new AppRankAiError(
        error instanceof Error ? `AI 请求失败：${error.message}` : "AI 请求失败",
        undefined,
      );
    }

    if (!response.ok) {
      throw new AppRankAiError(`AI 接口返回 HTTP ${response.status}`, response.status);
    }

    const body = (await response.json()) as OpenAiChatResponse;
    const message = body.choices?.[0]?.message;
    if (!message) {
      throw new AppRankAiError("AI 接口未返回有效消息", response.status);
    }

    const toolCalls = message.tool_calls ?? [];
    if (toolCalls.length > 0 && round < maxRounds) {
      messages.push({
        role: "assistant",
        content: message.content ?? null,
        tool_calls: toolCalls,
      });

      const toolOutputs = await Promise.all(
        toolCalls.map((call) => executeToolCall(call, options, defaultCountry)),
      );
      totalToolCalls += toolCalls.length;

      for (const [index, call] of toolCalls.entries()) {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: toolOutputs[index]!,
        });
      }
      continue;
    }

    const content = message.content?.trim();
    if (!content) {
      throw new AppRankAiError("AI 未生成有效回复内容", response.status);
    }
    return {
      reply: content,
      toolCalls: totalToolCalls,
    };
  }

  throw new AppRankAiError("AI 工具调用轮次超过上限", undefined);
}
