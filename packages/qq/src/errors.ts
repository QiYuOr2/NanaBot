export type QQSendErrorKind =
  | "platform_unavailable"
  | "reply_context_missing"
  | "reply_expired"
  | "permission_or_limit"
  | "unsupported_content"
  | "unknown";

export class QQSendError extends Error {
  readonly code?: string | number;
  readonly kind: QQSendErrorKind;

  constructor(
    message: string,
    options: { code?: string | number; cause?: unknown; kind?: QQSendErrorKind } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "QQSendError";
    this.code = options.code;
    this.kind = options.kind ?? classifyQQSendError(message, toNumericCode(options.code));
  }
}

export function toQQSendError(error: unknown): QQSendError {
  if (error instanceof QQSendError) return error;
  const code = extractErrorCode(error);
  const message = error instanceof Error ? error.message : "官方 QQ 消息发送失败";
  return new QQSendError(message, {
    code,
    kind: classifyQQSendError(message, toNumericCode(code)),
    cause: error,
  });
}

function extractErrorCode(error: unknown): string | number | undefined {
  if (error instanceof QQSendError) return error.code;
  if (!error || typeof error !== "object") return undefined;
  const record = error as { bizCode?: unknown; code?: unknown; err_code?: unknown };
  for (const candidate of [record.bizCode, record.code, record.err_code]) {
    if (typeof candidate === "number" || typeof candidate === "string") {
      return candidate;
    }
  }
  return undefined;
}

function toNumericCode(code: string | number | undefined): number | undefined {
  if (typeof code === "number") return Number.isFinite(code) ? code : undefined;
  if (typeof code === "string" && code.trim() !== "") {
    const parsed = Number(code);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function classifyQQSendError(message: string, code?: number): QQSendErrorKind {
  if (code === 304023 || code === 304024 || /expired|过期|msg_id|passive/i.test(message))
    return "reply_expired";
  if (
    code === 304019 ||
    code === 1100304 ||
    code === 40034100 ||
    code === 40034105 ||
    /permission|权限|次数|额度|频控|limit|quota|限|AT_EVERYONE_TIMES/i.test(message)
  )
    return "permission_or_limit";
  if (/unsupported|不支持|empty|内容为空/i.test(message)) return "unsupported_content";
  if (/connect|network|timeout|unavailable|未连接|连接/i.test(message))
    return "platform_unavailable";
  return "unknown";
}

/** 判断是否为 QQ 官方 @全体成员 因每日额度/次数限制导致的发送失败。 */
export function isAtAllQuotaLimitError(error: unknown): boolean {
  const numericCode = toNumericCode(extractErrorCode(error));
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (numericCode === 304019 || numericCode === 1100304 || numericCode === 40034100) return true;
  if (numericCode === 40034105 && /次数|额度|上限|频控|limit|quota|耗尽|超限/i.test(message)) {
    return true;
  }
  return /AT_EVERYONE_TIMES|at[_ -]?everyone.*(times|limit|quota)|@全体.*(次数|超限|上限|限制|额度|耗尽|用完)|每日.*(额度|次数|上限)|次数.*(限制|上限|超限|耗尽|用完)|额度.*(耗尽|用完|不足|上限)|exceed.*limit|quota/i.test(
    message,
  );
}
