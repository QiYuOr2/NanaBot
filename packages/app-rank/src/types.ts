/** iTunes 公开 RSS 榜单类型。 */
export type ChartFeedType =
  | "topgrossingapplications"
  | "topfreeapplications"
  | "toppaidapplications";

/** 应用的免费/付费榜单分类。 */
export type AppPriceChartType = "free" | "paid";

/** iTunes Search / Lookup 返回并归一化后的应用信息。 */
export interface AppStoreInfo {
  trackId: string;
  trackName: string;
  bundleId?: string;
  artistName?: string;
  price: number;
  formattedPrice?: string;
  currency?: string;
  primaryGenreId?: number;
  primaryGenreName?: string;
  trackViewUrl?: string;
}

/** 单个榜单的条目信息。 */
export interface RssChartEntry {
  rank: number;
  trackId: string;
  bundleId?: string;
  name: string;
  artist?: string;
  categoryId?: number;
  categoryName?: string;
}

/** 一次 iTunes RSS 榜单拉取的结果。 */
export interface RssChartSnapshot {
  country: string;
  feedType: ChartFeedType;
  genreId?: number;
  updatedAt?: string;
  entries: readonly RssChartEntry[];
}

/** 单个榜单内的命中名次。 */
export interface ChartRankHit {
  /** 1-based 排名；未在当前榜单前 chartSize 名内时为 null。 */
  rank: number | null;
  /** 本次拉取到的榜单总条数（如 100）。 */
  chartSize: number;
  /** 分类榜对应的分类 ID（总榜为空）。 */
  genreId?: number;
  /** 分类榜的展示名称（总榜为空）。 */
  genreName?: string;
  /** Apple RSS 榜单更新时间（ISO 字符串）。 */
  updatedAt?: string;
}

/** 某类榜单（畅销榜 或 免费/付费榜）的总榜 + 分类榜结果。 */
export interface ChartRankPair {
  overall: ChartRankHit;
  category?: ChartRankHit;
}

/** 指定应用排名的查询入参。 */
export interface AppRankQuery {
  term?: string;
  appId?: string;
  country?: string;
}

/** 未找到应用时的查询结果。 */
export interface AppRankNotFoundResult {
  found: false;
  country: string;
  query: string;
}

/** 找到应用后的完整排名结果。 */
export interface AppRankFoundResult {
  found: true;
  country: string;
  app: AppStoreInfo;
  priceType: AppPriceChartType;
  grossing: ChartRankPair;
  primary: ChartRankPair & { chartType: AppPriceChartType };
  updatedAt?: string;
}

export type AppRankResult = AppRankFoundResult | AppRankNotFoundResult;

/** RSS 榜单内存缓存接口，便于在 bot 进程中复用并降低 Apple 接口请求频次。 */
export interface RssChartCache {
  get(key: string): RssChartSnapshot | undefined;
  set(key: string, value: RssChartSnapshot): void;
  clear(): void;
}

/** iTunes 查询可选参数。 */
export interface ItunesQueryOptions {
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
  cache?: RssChartCache;
  /** RSS 榜单请求上限，Apple 公开接口通常返回最多 100 或 200 条。默认 200。 */
  limit?: number;
}

/** AI 自然语言工具调用查询入参。 */
export interface AppRankAgentOptions extends ItunesQueryOptions {
  apiKey: string;
  query: string;
  defaultCountry?: string;
  model?: string;
  baseUrl?: string;
  maxToolRounds?: number;
}

/** AI 代理返回结果。 */
export interface AppRankAgentResult {
  reply: string;
  toolCalls: number;
}
