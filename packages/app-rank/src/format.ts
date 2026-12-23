import { formatCountryLabel, formatGenreLabel } from "./itunes.ts";
import type { AppRankResult, ChartRankHit, ChartRankPair } from "./types.ts";

function formatHitRank(hit: ChartRankHit): string {
  if (hit.rank !== null) {
    return `#${hit.rank}`;
  }
  return hit.chartSize > 0 ? `未进前 ${hit.chartSize}` : "暂无数据";
}

function formatChartPair(pair: ChartRankPair): string {
  const parts = [`总榜 ${formatHitRank(pair.overall)}`];
  if (pair.category) {
    const label = pair.category.genreName ? `${pair.category.genreName}榜` : "分类榜";
    parts.push(`${label} ${formatHitRank(pair.category)}`);
  }
  return parts.join(" / ");
}

function formatUpdatedAt(iso?: string): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  const formatter = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return formatter.format(date).replace(/\//g, "-");
}

/** 将结构化 App Store 排名结果格式化为适合 QQ 群聊/私聊的纯文本消息。 */
export function formatAppRankReply(result: AppRankResult): string {
  const region = formatCountryLabel(result.country);
  if (!result.found) {
    return `在${region} App Store 未找到「${result.query}」，可以换个完整名称或附带地区重试。`;
  }

  const genre = formatGenreLabel(result.app.primaryGenreId, result.app.primaryGenreName);
  const priceText =
    result.priceType === "paid"
      ? (result.app.formattedPrice ?? `付费 ${result.app.price}`)
      : "免费";
  const primaryLabel = result.priceType === "paid" ? "付费榜" : "免费榜";

  const lines = [
    `${result.app.trackName}（${region} App Store）`,
    `分类：${genre ?? "应用"}｜${priceText}`,
    `畅销榜：${formatChartPair(result.grossing)}`,
    `${primaryLabel}：${formatChartPair(result.primary)}`,
  ];

  const updated = formatUpdatedAt(result.updatedAt);
  if (updated) {
    lines.push(`榜单更新：${updated}（北京时间）`);
  }

  return lines.join("\n");
}
