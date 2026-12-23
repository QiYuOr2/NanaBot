import { describe, expect, test, vi } from "vite-plus/test";
import {
  createRssChartCache,
  formatAppRankReply,
  ItunesApiError,
  normalizeCountryCode,
  parseAppIdInput,
  parseDirectRankQuery,
  queryAppRank,
} from "../src/index.ts";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeRssFeed(entries: { id: string; bundleId: string; name: string; genreId?: string }[]) {
  return {
    feed: {
      updated: { label: "2026-12-23T08:00:00Z" },
      entry: entries.map((item) => ({
        "im:name": { label: item.name },
        "im:artist": { label: "Studio" },
        id: {
          label: `https://apps.apple.com/cn/app/id${item.id}`,
          attributes: {
            "im:id": item.id,
            "im:bundleId": item.bundleId,
          },
        },
        category: {
          attributes: {
            "im:id": item.genreId ?? "6014",
            label: "游戏",
          },
        },
      })),
    },
  };
}

describe("country & input parsing", () => {
  test("normalizeCountryCode 支持中文地区、别名与 ISO 代码", () => {
    expect(normalizeCountryCode("日服")).toBe("jp");
    expect(normalizeCountryCode("美区")).toBe("us");
    expect(normalizeCountryCode("国区")).toBe("cn");
    expect(normalizeCountryCode("UK")).toBe("gb");
    expect(normalizeCountryCode("de")).toBe("de");
    expect(normalizeCountryCode("未知地区", "jp")).toBe("jp");
  });

  test("parseAppIdInput 识别纯数字 ID、id 前缀与 App Store 链接", () => {
    expect(parseAppIdInput("1467190251")).toEqual({ appId: "1467190251" });
    expect(parseAppIdInput("id1467190251")).toEqual({ appId: "1467190251" });
    expect(
      parseAppIdInput("https://apps.apple.com/jp/app/genshin-impact/id1517783697?mt=8"),
    ).toEqual({
      appId: "1517783697",
      country: "jp",
    });
    expect(parseAppIdInput("原神")).toBeUndefined();
  });

  test("parseDirectRankQuery 区分直接查询与自然语言句子", () => {
    expect(parseDirectRankQuery("原神")).toEqual({ term: "原神", country: "cn" });
    expect(parseDirectRankQuery("原神 日区")).toEqual({ term: "原神", country: "jp" });
    expect(parseDirectRankQuery("美服 Honkai")).toEqual({ term: "Honkai", country: "us" });
    expect(parseDirectRankQuery("Clash Royale")).toEqual({ term: "Clash Royale", country: "cn" });
    expect(parseDirectRankQuery("1467190251 jp")).toEqual({ appId: "1467190251", country: "jp" });
    expect(parseDirectRankQuery("帮我查一下原神日服畅销榜第几？")).toBeUndefined();
    expect(parseDirectRankQuery("原神和崩铁今天谁排得高")).toBeUndefined();
    expect(parseDirectRankQuery("日区")).toBeUndefined();
  });
});

describe("queryAppRank", () => {
  test("免费游戏同时查询畅销榜与免费榜的总榜及分类榜", async () => {
    const requestedUrls: string[] = [];
    const fetchMock: typeof globalThis.fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes("/search?")) {
        return jsonResponse({
          resultCount: 2,
          results: [
            {
              trackId: 1569029742,
              trackName: "云·原神",
              bundleId: "com.miHoYo.cloud",
              price: 0,
              formattedPrice: "免费",
              primaryGenreId: 6014,
              primaryGenreName: "Games",
            },
            {
              trackId: 1467190251,
              trackName: "原神",
              bundleId: "com.miHoYo.Yuanshen",
              artistName: "miHoYo Games",
              price: 0,
              formattedPrice: "免费",
              primaryGenreId: 6014,
              primaryGenreName: "Games",
            },
          ],
        });
      }
      if (url.includes("/topgrossingapplications/limit=200/json")) {
        return jsonResponse(
          makeRssFeed([
            { id: "1142110895", bundleId: "com.ss.Aweme", name: "抖音", genreId: "6016" },
            { id: "989673964", bundleId: "com.tencent.smoba", name: "王者荣耀" },
            { id: "1467190251", bundleId: "com.miHoYo.Yuanshen", name: "原神" },
          ]),
        );
      }
      if (url.includes("/topgrossingapplications/limit=200/genre=6014/json")) {
        return jsonResponse(
          makeRssFeed([
            { id: "989673964", bundleId: "com.tencent.smoba", name: "王者荣耀" },
            { id: "1467190251", bundleId: "com.miHoYo.Yuanshen", name: "原神" },
          ]),
        );
      }
      if (url.includes("/topfreeapplications/limit=200/json")) {
        return jsonResponse(
          makeRssFeed([
            { id: "1142110895", bundleId: "com.ss.Aweme", name: "抖音", genreId: "6016" },
          ]),
        );
      }
      if (url.includes("/topfreeapplications/limit=200/genre=6014/json")) {
        return jsonResponse(
          makeRssFeed([{ id: "1467190251", bundleId: "com.miHoYo.Yuanshen", name: "原神" }]),
        );
      }
      return jsonResponse({}, 404);
    });

    const cache = createRssChartCache();
    const result = await queryAppRank({ term: "原神", country: "cn" }, { fetch: fetchMock, cache });

    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.app.trackId).toBe("1467190251");
    expect(result.priceType).toBe("free");
    expect(result.grossing.overall.rank).toBe(3);
    expect(result.grossing.category?.rank).toBe(2);
    expect(result.primary.chartType).toBe("free");
    expect(result.primary.overall.rank).toBeNull();
    expect(result.primary.overall.chartSize).toBe(1);
    expect(result.primary.category?.rank).toBe(1);

    const text = formatAppRankReply(result);
    expect(text).toContain("原神（国区 App Store）");
    expect(text).toContain("分类：游戏｜免费");
    expect(text).toContain("畅销榜：总榜 #3 / 游戏榜 #2");
    expect(text).toContain("免费榜：总榜 未进前 1 / 游戏榜 #1");

    // 第二次查询命中 RSS 缓存，只新增 1 次 search 请求
    const callsBefore = requestedUrls.length;
    await queryAppRank({ term: "原神", country: "cn" }, { fetch: fetchMock, cache });
    expect(requestedUrls.length).toBe(callsBefore + 1);
  });

  test("付费应用自动查询畅销榜与付费榜", async () => {
    const fetchMock: typeof globalThis.fetch = vi.fn(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/lookup?")) {
        return jsonResponse({
          resultCount: 1,
          results: [
            {
              trackId: 6755228041,
              trackName: "潜水员戴夫",
              bundleId: "com.mintrocket.dave",
              price: 45,
              formattedPrice: "¥45.00",
              primaryGenreId: 6014,
              primaryGenreName: "Games",
            },
          ],
        });
      }
      if (url.includes("/toppaidapplications/")) {
        return jsonResponse(
          makeRssFeed([{ id: "6755228041", bundleId: "com.mintrocket.dave", name: "潜水员戴夫" }]),
        );
      }
      if (url.includes("/topgrossingapplications/")) {
        return jsonResponse(
          makeRssFeed([{ id: "989673964", bundleId: "com.tencent.smoba", name: "王者荣耀" }]),
        );
      }
      return jsonResponse({}, 404);
    });

    const result = await queryAppRank({ appId: "6755228041", country: "cn" }, { fetch: fetchMock });
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.priceType).toBe("paid");
    expect(result.primary.chartType).toBe("paid");
    expect(result.primary.overall.rank).toBe(1);
    expect(result.primary.category?.rank).toBe(1);
    expect(formatAppRankReply(result)).toContain("付费榜：总榜 #1 / 游戏榜 #1");
  });

  test("接口异常时显式抛出 ItunesApiError 而非吞错", async () => {
    const fetchMock: typeof globalThis.fetch = vi.fn(
      async () => new Response("error", { status: 503 }),
    );
    await expect(queryAppRank({ term: "原神" }, { fetch: fetchMock })).rejects.toBeInstanceOf(
      ItunesApiError,
    );
  });
});
