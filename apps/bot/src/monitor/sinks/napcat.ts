import type { PushLogPurpose } from "@nana/constants";
import type { MonitorEvent, MonitorSink } from "@nana/monitor";
import { isAtAllQuotaLimitError } from "@nana/qq";
import { atAllPart, textPart, type MessagePart } from "../../message/parts.ts";
import type { FeatureContext } from "../../core";

const AT_ALL_TOKEN = "{@all}";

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
  const content = text.replaceAll(AT_ALL_TOKEN, "").trim();

  for (const groupId of groupIds) {
    const isAdminGroup = groupId === context.adminGroupId;
    const messageSegments =
      options.allowAtAll && !isAdminGroup ? toMessageSegments(text) : [textPart(content)];

    try {
      await context.sendGroupMsg(
        groupId,
        { purpose: options.purpose, content, subject: streamer },
        messageSegments,
      );
    } catch (error) {
      let finalError = error;
      const hasAtAll = messageSegments.some((segment) => segment.type === "atAll");
      if (hasAtAll && isAtAllQuotaLimitError(error) && content) {
        try {
          await context.sendGroupMsg(
            groupId,
            { purpose: options.purpose, content, subject: streamer },
            [textPart(content)],
          );
          context.logger.warn(
            `[直播监控] 向群 ${groupId} 发送 "${streamer}" ${options.actionName}因 @全体 次数限制失败，已降级重发`,
          );
          await context.sendAdminMsg(
            [
              textPart(
                `向群 ${groupId} 发送 "${streamer}" ${options.actionName}时 @全体 次数受限，已降级重发`,
              ),
            ],
            { purpose: "notification", label: "降级通知" },
          );
          continue;
        } catch (fallbackError) {
          finalError = fallbackError;
        }
      }

      context.logger.error(
        `[直播监控] 向群 ${groupId} 发送 "${streamer}" ${options.actionName}失败`,
        finalError,
      );
      await context.sendAdminMsg(
        [
          textPart(`向群 ${groupId} 发送 "${streamer}" ${options.actionName}失败`),
          textPart(
            `错误信息: ${finalError instanceof Error ? finalError.message : JSON.stringify(finalError)}`,
          ),
        ],
        { purpose: "notification", label: "错误" },
      );
    }
  }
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
