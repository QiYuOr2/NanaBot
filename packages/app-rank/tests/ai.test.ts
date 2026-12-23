import { describe, expect, test, vi } from "vite-plus/test";
import { AppRankAiError, runAppRankAgent } from "../src/index.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("runAppRankAgent", () => {
  test("解析自然语言并调用 query_app_rank 工具返回最终排名回复", async () => {
    let aiTurn = 0;
    const fetchMock: typeof globalThis.fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.deepseek.com")) {
        aiTurn += 1;
        if (aiTurn === 1) {
          return jsonResponse({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: {
                        name: "query_app_rank",
                        arguments: JSON.stringify({ app_name: "原神", country: "jp" }),
                      },
                    },
                  ],
                },
              },
            ],
          });
        }
        return jsonResponse({
          choices: [
            {
              message: {
                content: "原神目前在日区 App Store 畅销榜总榜 #2（游戏榜 #1），免费榜未进前 1。",
              },
            },
          ],
        });
      }

      if (url.includes("itunes.apple.com/search")) {
        return jsonResponse({
          resultCount: 1,
          results: [
            {
              trackId: 1517783697,
              trackName: "原神",
              bundleId: "com.miHoYo.GenshinImpact",
              price: 0,
              formattedPrice: "無料",
              primaryGenreId: 6014,
              primaryGenreName: "Games",
            },
          ],
        });
      }

      if (url.includes("/topgrossingapplications/limit=200/json")) {
        return jsonResponse({
          feed: {
            updated: { label: "2026-12-23T08:00:00Z" },
            entry: [
              { "im:name": { label: "ChatGPT" }, id: { attributes: { "im:id": "6448311069" } } },
              { "im:name": { label: "原神" }, id: { attributes: { "im:id": "1517783697" } } },
            ],
          },
        });
      }

      if (url.includes("/topgrossingapplications/limit=200/genre=6014/json")) {
        return jsonResponse({
          feed: {
            entry: [
              { "im:name": { label: "原神" }, id: { attributes: { "im:id": "1517783697" } } },
            ],
          },
        });
      }

      if (url.includes("/topfreeapplications/")) {
        return jsonResponse({
          feed: {
            entry: [{ "im:name": { label: "Other" }, id: { attributes: { "im:id": "999999" } } }],
          },
        });
      }

      return jsonResponse({}, 404);
    });

    const result = await runAppRankAgent({
      apiKey: "fake-deepseek-key",
      query: "帮我查一下原神日服现在畅销榜排第几",
      fetch: fetchMock,
    });

    expect(result.toolCalls).toBe(1);
    expect(result.reply).toContain("日区");
    expect(result.reply).toContain("#2");
    expect(aiTurn).toBe(2);
  });

  test("缺少 apiKey 时显式抛出 AppRankAiError", async () => {
    await expect(
      runAppRankAgent({ apiKey: "   ", query: "查一下原神排名" }),
    ).rejects.toBeInstanceOf(AppRankAiError);
  });

  test("AI 接口 HTTP 错误时显式抛出 AppRankAiError", async () => {
    const fetchMock: typeof globalThis.fetch = vi.fn(
      async () => new Response("bad", { status: 401 }),
    );
    await expect(
      runAppRankAgent({
        apiKey: "fake-key",
        query: "查一下原神排名",
        fetch: fetchMock,
      }),
    ).rejects.toBeInstanceOf(AppRankAiError);
  });
});
