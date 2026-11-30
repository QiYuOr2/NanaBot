import { readConfig } from "@nana/config";
import {
  LIVE_DISCONNECT_GRACE_PERIOD_SECONDS,
  LIVE_GRACE_PERIOD_SECONDS,
  LIVE_MIN_NORMAL_DURATION_SECONDS,
} from "@nana/constants";
import { z } from "zod";

export interface MonitorMessageConfig {
  liveStart: string;
  liveEnd: string;
  liveResume?: string;
  liveCutOff?: string;
}

/** 某个主播自己的词云通知。词云属于这场直播的主播，不走全局推送目标。 */
export interface StreamerWordCloudConfig {
  /** 是否为该主播录制弹幕并在下播后推送词云。 */
  enabled: boolean;
  /** 词云推送目标群。空数组表示只录制、不推送。 */
  notifyGroups: number[];
}

export interface MonitorStreamerConfig {
  uid: number;
  roomId: number;
  streamer: string;
  /** 该主播的通知由哪个 QQ 账号发送；未配置时不分配发送账号。 */
  qqAccount?: string;
  notifyEnabled: boolean;
  notifyGroups: number[];
  messages: MonitorMessageConfig;
  /** 异常中断（超管切断 / 直播时长不足）宽限期（毫秒）。缺省使用监控默认值（10 分钟）。 */
  gracePeriodMs?: number;
  /** 正常时长直播断流防抖宽限期（毫秒）。缺省使用监控默认值（5 分钟）。 */
  disconnectGracePeriodMs?: number;
  /** 视为正常下播的最短直播时长（毫秒）。缺省使用监控默认值（30 分钟）。 */
  minNormalLiveMs?: number;
  wordCloud: StreamerWordCloudConfig;
}

export interface MonitorConfig {
  streamers: MonitorStreamerConfig[];
}

const StreamerWordCloudConfigSchema = z.object({
  enabled: z.boolean().default(true),
  notifyGroups: z.array(z.number().int().positive()).default([]),
});

const LiveMonitorDefaultsSchema = z.object({
  gracePeriodSeconds: z.number().int().min(0).default(LIVE_GRACE_PERIOD_SECONDS),
  disconnectGracePeriodSeconds: z
    .number()
    .int()
    .min(0)
    .default(LIVE_DISCONNECT_GRACE_PERIOD_SECONDS),
  minNormalLiveSeconds: z.number().int().min(0).default(LIVE_MIN_NORMAL_DURATION_SECONDS),
});

const UpMonitorConfigSchema = z
  .object({
    live: z.boolean(),
    // 直播相关字段在 live:false 时可以省略（例如只开启动态监控的 UP 主）。
    liveMonitorConfig: z
      .object({
        enableNotify: z.boolean().default(true),
        notifyGroups: z.array(z.number().int()),
        gracePeriodSeconds: z.number().int().min(0).optional(),
        disconnectGracePeriodSeconds: z.number().int().min(0).optional(),
        minNormalLiveSeconds: z.number().int().min(0).optional(),
        messageTemplate: z.object({
          start: z.string(),
          resume: z.string().optional(),
          cutOff: z.string().optional(),
        }),
      })
      .optional(),
    /** 不写则不为该主播录制或推送词云。 */
    wordcloud: StreamerWordCloudConfigSchema.optional(),
    qqAccount: z.string().min(1).optional(),
    uid: z.number().int(),
    liveRoomId: z.number().int().optional(),
    uname: z.string().min(1),
  })
  .superRefine((entry, context) => {
    if (!entry.live) return;
    if (entry.liveRoomId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["liveRoomId"],
        message: "live: true 时必须配置 liveRoomId",
      });
    }
    if (entry.liveMonitorConfig === undefined) {
      context.addIssue({
        code: "custom",
        path: ["liveMonitorConfig"],
        message: "live: true 时必须配置 liveMonitorConfig",
      });
    }
  });

type UpMonitorConfig = z.infer<typeof UpMonitorConfigSchema>;
type LiveMonitorDefaults = z.infer<typeof LiveMonitorDefaultsSchema>;

const NanaMonitorConfigSchema = z.object({
  liveMonitor: LiveMonitorDefaultsSchema.optional(),
  up: z.array(UpMonitorConfigSchema),
});

/** 从 `nana.config.yaml` 读取直播监控配置，只保留 `live: true` 的主播。 */
export function loadMonitorConfig(): MonitorConfig {
  const config = NanaMonitorConfigSchema.parse(readConfig());
  const defaults = config.liveMonitor ?? {
    gracePeriodSeconds: LIVE_GRACE_PERIOD_SECONDS,
    disconnectGracePeriodSeconds: LIVE_DISCONNECT_GRACE_PERIOD_SECONDS,
    minNormalLiveSeconds: LIVE_MIN_NORMAL_DURATION_SECONDS,
  };

  return {
    streamers: config.up
      .filter((monitorConfig) => monitorConfig.live)
      .map((monitorConfig) => toMonitorStreamerConfig(monitorConfig, defaults)),
  };
}

function toMonitorStreamerConfig(
  config: UpMonitorConfig,
  defaults: LiveMonitorDefaults,
): MonitorStreamerConfig {
  // schema 的 superRefine 已保证 live:true 的条目一定有这两个字段。
  if (config.liveRoomId === undefined || config.liveMonitorConfig === undefined) {
    throw new Error(
      `主播 ${config.uname} 启用了直播监控，但缺少 liveRoomId 或 liveMonitorConfig。`,
    );
  }
  const gracePeriodSeconds =
    config.liveMonitorConfig.gracePeriodSeconds ?? defaults.gracePeriodSeconds;
  const disconnectGracePeriodSeconds =
    config.liveMonitorConfig.disconnectGracePeriodSeconds ?? defaults.disconnectGracePeriodSeconds;
  const minNormalLiveSeconds =
    config.liveMonitorConfig.minNormalLiveSeconds ?? defaults.minNormalLiveSeconds;

  return {
    uid: config.uid,
    roomId: config.liveRoomId,
    streamer: config.uname,
    qqAccount: config.qqAccount,
    notifyEnabled: config.liveMonitorConfig.enableNotify,
    notifyGroups: config.liveMonitorConfig.notifyGroups,
    messages: {
      liveStart: config.liveMonitorConfig.messageTemplate.start,
      liveEnd: `${config.uname} 下播了`,
      ...(config.liveMonitorConfig.messageTemplate.resume !== undefined
        ? { liveResume: config.liveMonitorConfig.messageTemplate.resume }
        : {}),
      ...(config.liveMonitorConfig.messageTemplate.cutOff !== undefined
        ? { liveCutOff: config.liveMonitorConfig.messageTemplate.cutOff }
        : {}),
    },
    gracePeriodMs: gracePeriodSeconds * 1000,
    disconnectGracePeriodMs: disconnectGracePeriodSeconds * 1000,
    minNormalLiveMs: minNormalLiveSeconds * 1000,
    wordCloud: {
      enabled: config.wordcloud?.enabled ?? false,
      notifyGroups: config.wordcloud?.notifyGroups ?? [],
    },
  };
}
