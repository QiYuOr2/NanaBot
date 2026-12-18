import type { PushLogPurpose } from "@nana/constants";
import type { MonitorEvent, MonitorSink } from "@nana/monitor";
import { isAtAllQuotaLimitError } from "@nana/qq";
import { atAllPart, textPart, type MessagePart } from "../../message/parts.ts";
import type { FeatureContext } from "../../core";

const AT_ALL_TOKEN = "{@all}";
const OFFICIAL_AT_ALL_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** 按官方账号上下文记录各群最近一次消耗 @全体 额度的自然日（北京时间 YYYY-MM-DD）。 */
const officialAtAllUsedByContext = new WeakMap<FeatureContext, Map<number, string>>();

/** 把直播监控事件转换成 QQ 群 / 管理员的推送通知，并记录推送结果。 */
export function createNapcatMonitorSink(
  context: FeatureContext,
  notifyGroupIds: number[] = [],
  notifyEnabled = true,
): MonitorSink {
  return {
    async handle(event: MonitorEvent) {
      if (!notifyEnabled) {
        return;
      }

      switch (event.type) {
        case "live.started":
          await sendGroupText(context, notifyGroupIds, event.message, event.streamer, {
            purpose: "live.start",
            actionName: "开播通知",
            allowAtAll: true,
          });
          return;
        case "live.resumed":
          if (event.silent) {
            return;
          }
          await sendGroupText(context, notifyGroupIds, event.message, event.streamer, {
            purpose: "live.resume",
            actionName: "恢复开播通知",
            allowAtAll: false,
          });
          return;
        case "live.cutoff":
          await sendGroupText(context, notifyGroupIds, event.message, event.streamer, {
            purpose: "live.cutoff",
            actionName: "超管切断通知",
            allowAtAll: false,
          });
          return;
        case "monitor.test":
          await context.sendAdminMsg(toMessageSegments(`直播间连接测试 ${AT_ALL_TOKEN}`), {
            purpose: "notification",
            label: "测试",
          });
          return;
        case "connection.open":
          if (notifyGroupIds.length) {
            await context.sendAdminMsg(
              [
                textPart(`对应直播间 ${event.roomId}\n`),
                textPart(`已配置 ${notifyGroupIds.join(",")}\n`),
                textPart(`AdminID ${context.adminGroupId}`),
              ],
              { purpose: "app.online" },
            );
          }
          return;
        case "connection.error":
          await context.sendAdminText("发现了一个问题，请上线检查", {
            purpose: "notification",
            label: "错误",
          });
          return;
        case "live.ended":
        case "connection.close":
          return;
      }
    },
  };
}

interface SendGroupOptions {
  purpose: PushLogPurpose;
  actionName: string;
  allowAtAll: boolean;
}

async function sendGroupText(
  context: FeatureContext,
  groupIds: number[],
  text: string,
  streamer: string,
  options: SendGroupOptions,
) {
  const content = stripAtAllToken(text);
  const today = formatShanghaiDate(new Date());

  for (const groupId of groupIds) {
    const isAdminGroup = groupId === context.adminGroupId;
    const wantsAtAll = options.allowAtAll && !isAdminGroup && text.includes(AT_ALL_TOKEN);
    const skipOfficialAtAll = wantsAtAll && hasUsedOfficialAtAllToday(context, groupId, today);
    const sendWithAtAll = wantsAtAll && !skipOfficialAtAll;
    const messageSegments = sendWithAtAll ? toMessageSegments(text) : [textPart(content)];

    try {
      await context.sendGroupMsg(
        groupId,
        { purpose: options.purpose, content, subject: streamer },
        messageSegments,
      );
      if (sendWithAtAll) {
        markOfficialAtAllUsedToday(context, groupId, today);
      } else if (skipOfficialAtAll) {
        context.logger.info(
          `[直播监控] 群 ${groupId} 今日官方 @全体 额度已用，发送 "${streamer}" ${options.actionName}已自动省略 @全体`,
        );
      }
    } catch (error) {
      let finalError = error;
      if (sendWithAtAll && isAtAllQuotaLimitError(error) && content) {
        markOfficialAtAllUsedToday(context, groupId, today);
        let fallbackDelivered = false;
        try {
          await context.sendGroupMsg(
            groupId,
            { purpose: options.purpose, content, subject: streamer },
            [textPart(content)],
          );
          fallbackDelivered = true;
        } catch (fallbackError) {
          finalError = fallbackError;
        }

        if (fallbackDelivered) {
          context.logger.warn(
            `[直播监控] 向群 ${groupId} 发送 "${streamer}" ${options.actionName}因 @全体 次数限制失败，已降级重发`,
          );
          await notifyAdminSafely(
            context,
            [
              textPart(
                `向群 ${groupId} 发送 "${streamer}" ${options.actionName}时 @全体 次数受限，已降级重发`,
              ),
            ],
            { purpose: "notification", label: "降级通知" },
            `群 ${groupId} "${streamer}" ${options.actionName}降级通知`,
          );
          continue;
        }
      }

      context.logger.error(
        `[直播监控] 向群 ${groupId} 发送 "${streamer}" ${options.actionName}失败`,
        finalError,
      );
      await notifyAdminSafely(
        context,
        [
          textPart(`向群 ${groupId} 发送 "${streamer}" ${options.actionName}失败`),
          textPart(
            `错误信息: ${finalError instanceof Error ? finalError.message : JSON.stringify(finalError)}`,
          ),
        ],
        { purpose: "notification", label: "错误" },
        `群 ${groupId} "${streamer}" ${options.actionName}错误通知`,
      );
    }
  }
}

async function notifyAdminSafely(
  context: FeatureContext,
  messages: MessagePart[],
  purpose: { purpose: PushLogPurpose; label?: string },
  description: string,
): Promise<void> {
  try {
    await context.sendAdminMsg(messages, purpose);
  } catch (adminError) {
    context.logger.error(`[直播监控] 发送管理群通知失败（${description}）`, adminError);
  }
}

function formatShanghaiDate(date: Date): string {
  return OFFICIAL_AT_ALL_DATE_FORMATTER.format(date);
}

function hasUsedOfficialAtAllToday(
  context: FeatureContext,
  groupId: number,
  today: string,
): boolean {
  if (context.provider !== "official") {
    return false;
  }
  return officialAtAllUsedByContext.get(context)?.get(groupId) === today;
}

function markOfficialAtAllUsedToday(context: FeatureContext, groupId: number, today: string): void {
  if (context.provider !== "official") {
    return;
  }
  let used = officialAtAllUsedByContext.get(context);
  if (!used) {
    used = new Map<number, string>();
    officialAtAllUsedByContext.set(context, used);
  }
  used.set(groupId, today);
}

function stripAtAllToken(text: string): string {
  return text
    .replaceAll(AT_ALL_TOKEN, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]{2,}/g, " ").trim())
    .filter((line, index, lines) => line !== "" || (index > 0 && index < lines.length - 1))
    .join("\n")
    .trim();
}

function toMessageSegments(text: string): MessagePart[] {
  if (!text.includes(AT_ALL_TOKEN)) {
    return [textPart(text)];
  }

  return text.split(AT_ALL_TOKEN).flatMap((part, index, parts) => {
    const segments: MessagePart[] = [];
    if (part) {
      segments.push(textPart(part));
    }
    if (index < parts.length - 1) {
      segments.push(atAllPart());
    }
    return segments;
  });
}
