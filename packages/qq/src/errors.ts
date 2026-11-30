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
    this.kind = options.kind ?? classifyQQSendError(message);
  }
}

export function toQQSendError(error: unknown): QQSendError {
  if (error instanceof QQSendError) return error;
  const code = error && typeof error === "object" && "bizCode" in error ? error.bizCode : undefined;
  const message = error instanceof Error ? error.message : "官方 QQ 消息发送失败";
  return new QQSendError(error instanceof Error ? error.message : "官方 QQ 消息发送失败", {
    code: typeof code === "number" || typeof code === "string" ? code : undefined,
    kind: classifyQQSendError(message, typeof code === "number" ? code : undefined),
    cause: error,
  });
}

function classifyQQSendError(message: string, code?: number): QQSendErrorKind {
  if (code === 304023 || code === 304024 || /expired|过期|msg_id|passive/i.test(message))
    return "reply_expired";
  if (
    code === 40034100 ||
    code === 40034105 ||
    /permission|权限|次数|额度|频控|limit|quota|限/i.test(message)
  )
    return "permission_or_limit";
  if (/unsupported|不支持|empty|内容为空/i.test(message)) return "unsupported_content";
  if (/connect|network|timeout|unavailable|未连接|连接/i.test(message))
    return "platform_unavailable";
  return "unknown";
}

/** 判断是否为 QQ 官方 @全体成员 因每日额度/次数限制导致的发送失败。 */
export function isAtAllQuotaLimitError(error: unknown): boolean {
  const code =
    error instanceof QQSendError
      ? error.code
      : error && typeof error === "object" && "code" in error
        ? (error as { code?: unknown }).code
        : error && typeof error === "object" && "bizCode" in error
          ? (error as { bizCode?: unknown }).bizCode
          : undefined;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (Number(code) === 40034100) return true;
  if (Number(code) === 40034105 && /次数|额度|上限|频控|limit|quota|耗尽/i.test(message)) {
    return true;
  }
  return /每日.*(额度|次数|上限)|次数.*(限制|上限|耗尽|用完)|额度.*(耗尽|用完|不足|上限)|exceed.*limit|quota/i.test(
    message,
  );
}
