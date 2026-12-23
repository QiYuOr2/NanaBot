import type {
  AppPriceChartType,
  AppRankQuery,
  AppRankResult,
  AppStoreInfo,
  ChartFeedType,
  ChartRankHit,
  ItunesQueryOptions,
  RssChartCache,
  RssChartEntry,
  RssChartSnapshot,
} from "./types.ts";

const ITUNES_BASE_URL = "https://itunes.apple.com";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RSS_LIMIT = 200;
const DEFAULT_CACHE_TTL_MS = 5 * 60_000;

export const DEFAULT_COUNTRY = "cn";

const COUNTRY_ALIASES: Record<string, string> = {
  cn: "cn",
  china: "cn",
  中国: "cn",
  中国区: "cn",
  国区: "cn",
  国服: "cn",
  大陆: "cn",
  内地: "cn",
  jp: "jp",
  japan: "jp",
  日本: "jp",
  日区: "jp",
  日服: "jp",
  us: "us",
  usa: "us",
  美国: "us",
  美区: "us",
  美服: "us",
  hk: "hk",
  hongkong: "hk",
  香港: "hk",
  港区: "hk",
  港服: "hk",
  tw: "tw",
  taiwan: "tw",
  台湾: "tw",
  台区: "tw",
  台服: "tw",
  kr: "kr",
  korea: "kr",
  韩国: "kr",
  韩区: "kr",
  韩服: "kr",
  gb: "gb",
  uk: "gb",
  英国: "gb",
  英区: "gb",
  sg: "sg",
  singapore: "sg",
  新加坡: "sg",
  新马: "sg",
  au: "au",
  australia: "au",
  澳洲: "au",
  澳大利亚: "au",
  ca: "ca",
  canada: "ca",
  加拿大: "ca",
  de: "de",
  germany: "de",
  德国: "de",
  fr: "fr",
  france: "fr",
  法国: "fr",
};

const COUNTRY_LABELS: Record<string, string> = {
  cn: "国区",
  jp: "日区",
  us: "美区",
  hk: "港区",
  tw: "台区",
  kr: "韩区",
  gb: "英区",
  sg: "新加坡区",
  au: "澳区",
  ca: "加区",
  de: "德区",
  fr: "法区",
};

const GENRE_LABELS: Record<number, string> = {
  6000: "商务",
  6001: "天气",
  6002: "工具",
  6003: "旅游",
  6004: "体育",
  6005: "社交",
  6006: "参考",
  6007: "效率",
  6008: "摄影与录像",
  6009: "新闻",
  6010: "导航",
  6011: "音乐",
  6012: "生活",
  6013: "健康健美",
  6014: "游戏",
  6015: "财务",
  6016: "娱乐",
  6017: "教育",
  6018: "图书",
  6020: "医疗",
  6023: "美食佳饮",
  6024: "购物",
  6026: "开发者工具",
  6027: "图形和设计",
};

export class ItunesApiError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
  ) {
    super(message);
    this.name = "ItunesApiError";
  }
}

/** 归一化国家/地区码；未识别且不符合两位 ISO 码时回退到 defaultCountry。 */
export function normalizeCountryCode(raw?: string, defaultCountry = DEFAULT_COUNTRY): string {
  if (!raw) return defaultCountry;
  const trimmed = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!trimmed) return defaultCountry;
  const mapped = COUNTRY_ALIASES[trimmed];
  if (mapped) return mapped;
  if (/^[a-z]{2}$/.test(trimmed)) return trimmed;
  return defaultCountry;
}

/** 判断一个词是否为已知地区标识（仅识别显式别名，避免把两字母应用名误判为地区）。 */
export function matchKnownCountryToken(token: string): string | undefined {
  const normalized = token.trim().toLowerCase().replace(/\s+/g, "");
  if (!normalized) return undefined;
  return COUNTRY_ALIASES[normalized];
}

/** 返回地区的中文展示名（如 `cn` -> `国区`）。 */
export function formatCountryLabel(country: string): string {
  const code = country.trim().toLowerCase();
  return COUNTRY_LABELS[code] ?? code.toUpperCase();
}

/** 返回分类的中文展示名，未映射时回退到 Apple 返回的原始分类名。 */
export function formatGenreLabel(genreId?: number, fallbackName?: string): string | undefined {
  if (genreId !== undefined && GENRE_LABELS[genreId]) {
    return GENRE_LABELS[genreId];
  }
  return fallbackName;
}

/**
 * 从用户输入中识别 App Store ID 或 App Store 链接。
 * 支持：`1467190251`、`id1467190251`、`https://apps.apple.com/jp/app/xxx/id1467190251`。
 */
export function parseAppIdInput(raw: string): { appId: string; country?: string } | undefined {
  const trimmed = raw.trim();
  const pureId = /^(?:id)?(\d{6,15})$/i.exec(trimmed);
  if (pureId) {
    return { appId: pureId[1]! };
  }
  const urlMatch =
    /^https?:\/\/(?:apps|itunes)\.apple\.com\/(?:([a-z]{2})\/)?app\/[^?\s]*?id(\d{6,15})/i.exec(
      trimmed,
    );
  if (urlMatch) {
    return {
      appId: urlMatch[2]!,
      ...(urlMatch[1] ? { country: urlMatch[1].toLowerCase() } : {}),
    };
  }
  return undefined;
}

const NATURAL_LANGUAGE_HINT_RE =
  /[？?，,。！!]|(?:帮我|请|查一下|查询|看看|告诉我|现在|今天|目前|排第几|第几|排名|榜单|畅销|免费|付费|对比|比较|谁高|哪[个家款]|以及|还有|顺便|一下|吗|呢)/;

/**
 * 判断用户输入是否可直接作为「应用名/ID + 可选地区」处理，无需调用大模型。
 * 返回 undefined 表示更适合交给 AI 自然语言工具调用。
 */
export function parseDirectRankQuery(
  rawText: string,
  defaultCountry = DEFAULT_COUNTRY,
): AppRankQuery | undefined {
  const trimmed = rawText.trim();
  if (!trimmed || NATURAL_LANGUAGE_HINT_RE.test(trimmed)) {
    return undefined;
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 3) {
    return undefined;
  }

  // 单 token：纯 ID、App Store 链接或简短应用名
  if (tokens.length === 1) {
    const idMatch = parseAppIdInput(tokens[0]!);
    if (idMatch) {
      return {
        appId: idMatch.appId,
        country: idMatch.country ?? defaultCountry,
      };
    }
    if (matchKnownCountryToken(tokens[0]!)) {
      return undefined;
    }
    return { term: tokens[0]!, country: defaultCountry };
  }

  // 多 token：检查首尾是否是地区词（例如 `原神 日区`、`日区 原神`、`Fate Grand Order jp`）
  const lastCountry = matchKnownCountryToken(tokens[tokens.length - 1]!);
  if (lastCountry) {
    const rest = tokens.slice(0, -1).join(" ").trim();
    const idMatch = parseAppIdInput(rest);
    return idMatch
      ? { appId: idMatch.appId, country: lastCountry }
      : { term: rest, country: lastCountry };
  }

  const firstCountry = matchKnownCountryToken(tokens[0]!);
  if (firstCountry) {
    const rest = tokens.slice(1).join(" ").trim();
    const idMatch = parseAppIdInput(rest);
    return idMatch
      ? { appId: idMatch.appId, country: firstCountry }
      : { term: rest, country: firstCountry };
  }

  // 2~3 个英文词组成的应用名（例如 `Honkai Star Rail`、`Clash Royale`）
  if (tokens.every((token) => /^[A-Za-z0-9:.'&+-]+$/.test(token))) {
    return { term: trimmed, country: defaultCountry };
  }

  return undefined;
}

/** 创建带 TTL 的内存 RSS 榜单缓存。 */
export function createRssChartCache(ttlMs = DEFAULT_CACHE_TTL_MS): RssChartCache {
  const store = new Map<string, { value: RssChartSnapshot; expiresAt: number }>();
  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() >= entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key, value) {
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      if (store.size > 200) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
    },
    clear() {
      store.clear();
    },
  };
}

interface RawItunesSearchItem {
  trackId?: number | string;
  trackName?: string;
  bundleId?: string;
  artistName?: string;
  price?: number;
  formattedPrice?: string;
  currency?: string;
  primaryGenreId?: number;
  primaryGenreName?: string;
  trackViewUrl?: string;
}

interface RawItunesSearchResponse {
  resultCount?: number;
  results?: RawItunesSearchItem[];
}

interface RawRssEntry {
  "im:name"?: { label?: string };
  "im:artist"?: { label?: string };
  id?: {
    label?: string;
    attributes?: {
      "im:id"?: string;
      "im:bundleId"?: string;
    };
  };
  category?: {
    attributes?: {
      "im:id"?: string;
      label?: string;
      term?: string;
    };
  };
}

interface RawRssResponse {
  feed?: {
    updated?: { label?: string };
    entry?: RawRssEntry | RawRssEntry[];
  };
}

function toAppStoreInfo(item: RawItunesSearchItem): AppStoreInfo | undefined {
  if (item.trackId === undefined || !item.trackName) return undefined;
  return {
    trackId: String(item.trackId),
    trackName: item.trackName,
    ...(item.bundleId ? { bundleId: item.bundleId } : {}),
    ...(item.artistName ? { artistName: item.artistName } : {}),
    price: typeof item.price === "number" && Number.isFinite(item.price) ? item.price : 0,
    ...(item.formattedPrice ? { formattedPrice: item.formattedPrice } : {}),
    ...(item.currency ? { currency: item.currency } : {}),
    ...(typeof item.primaryGenreId === "number" ? { primaryGenreId: item.primaryGenreId } : {}),
    ...(item.primaryGenreName ? { primaryGenreName: item.primaryGenreName } : {}),
    ...(item.trackViewUrl ? { trackViewUrl: item.trackViewUrl } : {}),
  };
}

async function fetchJson<T>(url: string, options: ItunesQueryOptions = {}): Promise<T> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeout = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (error) {
    throw new ItunesApiError(
      error instanceof Error ? `iTunes 请求失败：${error.message}` : "iTunes 请求失败",
      undefined,
    );
  }

  if (!response.ok) {
    throw new ItunesApiError(`iTunes 接口返回 HTTP ${response.status}`, response.status);
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ItunesApiError("iTunes 接口返回了无效 JSON", response.status);
  }
}

/** 通过 iTunes Search API 搜索指定地区的 iOS 应用。 */
export async function searchApps(
  term: string,
  options: ItunesQueryOptions & { country?: string; limit?: number } = {},
): Promise<AppStoreInfo[]> {
  const trimmed = term.trim();
  if (!trimmed) return [];
  const country = normalizeCountryCode(options.country);
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 25);
  const params = new URLSearchParams({
    term: trimmed,
    country,
    entity: "software",
    limit: String(limit),
  });
  const data = await fetchJson<RawItunesSearchResponse>(
    `${ITUNES_BASE_URL}/search?${params.toString()}`,
    options,
  );
  return (data.results ?? [])
    .map(toAppStoreInfo)
    .filter((item): item is AppStoreInfo => item !== undefined);
}

/** 通过 iTunes Lookup API 按 trackId 查询单个应用。 */
export async function lookupAppById(
  appId: string,
  options: ItunesQueryOptions & { country?: string } = {},
): Promise<AppStoreInfo | undefined> {
  const cleaned = appId.trim().replace(/^id/i, "");
  if (!/^\d+$/.test(cleaned)) return undefined;
  const country = normalizeCountryCode(options.country);
  const params = new URLSearchParams({
    id: cleaned,
    country,
  });
  const data = await fetchJson<RawItunesSearchResponse>(
    `${ITUNES_BASE_URL}/lookup?${params.toString()}`,
    options,
  );
  const first = data.results?.[0];
  return first ? toAppStoreInfo(first) : undefined;
}

function normalizeNameForMatch(name: string): string {
  return name.toLowerCase().replace(/[\s\-_:：·•—–()（）【】「」『』.,!！?？]/g, "");
}

/** 从搜索结果中挑出最匹配用户关键词的候选应用。 */
export function selectBestApp(
  candidates: readonly AppStoreInfo[],
  term: string,
): AppStoreInfo | undefined {
  if (candidates.length === 0) return undefined;
  const lowerTerm = term.trim().toLowerCase();
  const normalizedTerm = normalizeNameForMatch(term);

  const exact = candidates.find((item) => item.trackName.trim().toLowerCase() === lowerTerm);
  if (exact) return exact;

  const normalizedExact = candidates.find(
    (item) => normalizeNameForMatch(item.trackName) === normalizedTerm,
  );
  if (normalizedExact) return normalizedExact;

  const prefixMatch = candidates.find((item) =>
    normalizeNameForMatch(item.trackName).startsWith(normalizedTerm),
  );
  if (prefixMatch) return prefixMatch;

  return candidates[0];
}

/** 拉取 iTunes 公开 RSS 榜单 JSON，支持可选分类 genreId 与内存缓存。 */
export async function fetchRssChart(
  country: string,
  feedType: ChartFeedType,
  genreId?: number,
  options: ItunesQueryOptions = {},
): Promise<RssChartSnapshot> {
  const normalizedCountry = normalizeCountryCode(country);
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_RSS_LIMIT, 1), 200);
  const cacheKey = `${normalizedCountry}:${feedType}:${genreId ?? "all"}:${limit}`;
  const cached = options.cache?.get(cacheKey);
  if (cached) return cached;

  const genreSegment = genreId !== undefined ? `/genre=${genreId}` : "";
  const url = `${ITUNES_BASE_URL}/${normalizedCountry}/rss/${feedType}/limit=${limit}${genreSegment}/json`;
  const data = await fetchJson<RawRssResponse>(url, options);
  const rawEntry = data.feed?.entry;
  const rawEntries = Array.isArray(rawEntry) ? rawEntry : rawEntry ? [rawEntry] : [];

  const entries: RssChartEntry[] = [];
  for (const [index, entry] of rawEntries.entries()) {
    const trackId = entry.id?.attributes?.["im:id"];
    if (!trackId) continue;
    const categoryIdRaw = entry.category?.attributes?.["im:id"];
    const parsedCategoryId = categoryIdRaw ? Number(categoryIdRaw) : Number.NaN;
    entries.push({
      rank: index + 1,
      trackId,
      ...(entry.id?.attributes?.["im:bundleId"]
        ? { bundleId: entry.id.attributes["im:bundleId"] }
        : {}),
      name: entry["im:name"]?.label ?? "",
      ...(entry["im:artist"]?.label ? { artist: entry["im:artist"].label } : {}),
      ...(Number.isInteger(parsedCategoryId) ? { categoryId: parsedCategoryId } : {}),
      ...(entry.category?.attributes?.label
        ? { categoryName: entry.category.attributes.label }
        : {}),
    });
  }

  const snapshot: RssChartSnapshot = {
    country: normalizedCountry,
    feedType,
    ...(genreId !== undefined ? { genreId } : {}),
    ...(data.feed?.updated?.label ? { updatedAt: data.feed.updated.label } : {}),
    entries,
  };
  options.cache?.set(cacheKey, snapshot);
  return snapshot;
}

function findRankInSnapshot(
  snapshot: RssChartSnapshot,
  app: AppStoreInfo,
  genreName?: string,
): ChartRankHit {
  const hit = snapshot.entries.find(
    (entry) =>
      entry.trackId === app.trackId ||
      (app.bundleId !== undefined && entry.bundleId === app.bundleId),
  );
  return {
    rank: hit ? hit.rank : null,
    chartSize: snapshot.entries.length,
    ...(snapshot.genreId !== undefined ? { genreId: snapshot.genreId } : {}),
    ...(genreName ? { genreName } : {}),
    ...(snapshot.updatedAt ? { updatedAt: snapshot.updatedAt } : {}),
  };
}

/**
 * 查询指定应用在 App Store 的畅销榜及免费/付费榜排名（同时查总榜与主分类榜）。
 */
export async function queryAppRank(
  query: AppRankQuery,
  options: ItunesQueryOptions = {},
): Promise<AppRankResult> {
  let appId = query.appId?.trim();
  let countryInput = query.country;

  if (!appId && query.term) {
    const parsed = parseAppIdInput(query.term);
    if (parsed) {
      appId = parsed.appId;
      countryInput = countryInput ?? parsed.country;
    }
  }

  const country = normalizeCountryCode(countryInput);
  let app: AppStoreInfo | undefined;

  if (appId) {
    app = await lookupAppById(appId, { ...options, country });
  } else if (query.term?.trim()) {
    const candidates = await searchApps(query.term, { ...options, country, limit: 8 });
    app = selectBestApp(candidates, query.term);
  }

  if (!app) {
    return {
      found: false,
      country,
      query: query.term?.trim() || appId || "",
    };
  }

  const priceType: AppPriceChartType = app.price > 0 ? "paid" : "free";
  const primaryFeed: ChartFeedType =
    priceType === "paid" ? "toppaidapplications" : "topfreeapplications";
  const genreId = app.primaryGenreId;
  const genreName = formatGenreLabel(genreId, app.primaryGenreName);

  const [overallGrossing, overallPrimary, categoryGrossing, categoryPrimary] = await Promise.all([
    fetchRssChart(country, "topgrossingapplications", undefined, options),
    fetchRssChart(country, primaryFeed, undefined, options),
    genreId !== undefined
      ? fetchRssChart(country, "topgrossingapplications", genreId, options)
      : Promise.resolve(undefined),
    genreId !== undefined
      ? fetchRssChart(country, primaryFeed, genreId, options)
      : Promise.resolve(undefined),
  ]);

  const updatedAt =
    overallGrossing.updatedAt ??
    overallPrimary.updatedAt ??
    categoryGrossing?.updatedAt ??
    categoryPrimary?.updatedAt;

  return {
    found: true,
    country,
    app,
    priceType,
    grossing: {
      overall: findRankInSnapshot(overallGrossing, app),
      ...(categoryGrossing
        ? { category: findRankInSnapshot(categoryGrossing, app, genreName) }
        : {}),
    },
    primary: {
      chartType: priceType,
      overall: findRankInSnapshot(overallPrimary, app),
      ...(categoryPrimary ? { category: findRankInSnapshot(categoryPrimary, app, genreName) } : {}),
    },
    ...(updatedAt ? { updatedAt } : {}),
  };
}
