/** 错误码 → 中文映射（固定集合，见 docs/ARCHITECTURE.md 契约）。 */

export const KNOWN_ERROR_CODES = [
  'AUTH_FAILED',
  'SSH_UNREACHABLE',
  'HOST_KEY_UNKNOWN',
  'HOST_KEY_MISMATCH',
  'FORWARD_FAILED',
  'INVALID_CONFIG',
  'CANCELLED',
  'INTERNAL',
] as const;

export type KnownErrorCode = (typeof KNOWN_ERROR_CODES)[number];

export const ERROR_MESSAGES: Record<KnownErrorCode, string> = {
  AUTH_FAILED: '认证失败：请检查用户名与密码/私钥',
  SSH_UNREACHABLE: 'SSH 不可达：请检查主机、端口与网络',
  HOST_KEY_UNKNOWN: '未知主机密钥',
  HOST_KEY_MISMATCH: '主机密钥已改变：可能存在中间人攻击，拒绝连接',
  FORWARD_FAILED: '端口转发失败：请检查远程主机/端口与本地端口',
  INVALID_CONFIG: '配置不正确：请检查填写的字段',
  CANCELLED: '已取消',
  INTERNAL: '内部错误：请稍后重试',
};

/** 将错误码映射为中文提示。未知码原样带出 code。 */
export function errorMessageForCode(code: string | null | undefined): string {
  if (!code) return '未知错误：请稍后重试';
  const known = (KNOWN_ERROR_CODES as readonly string[]).includes(code)
    ? (ERROR_MESSAGES as Record<string, string>)[code]
    : undefined;
  if (known) return known;
  return `错误：${code}`;
}

export interface NormalizedError {
  code: string;
  message: string;
}

/**
 * 将任意 native reject（{ code?, message? } 形状）归一化为 { code, message }。
 * 契约保证 message 不含秘密；未知 code 降级为 INTERNAL 并原样带出 code。
 */
export function normalizeError(err: unknown): NormalizedError {
  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    const codeRaw = typeof obj.code === 'string' ? obj.code : undefined;
    const code = codeRaw ?? 'INTERNAL';
    const known = codeRaw !== undefined && (KNOWN_ERROR_CODES as readonly string[]).includes(codeRaw);
    const nativeMessage = typeof obj.message === 'string' ? obj.message.trim() : '';
    const base = known ? ERROR_MESSAGES[codeRaw as KnownErrorCode] : errorMessageForCode(code);
    const message = nativeMessage ? `${base}（${nativeMessage}）` : base;
    return { code, message };
  }
  if (err instanceof Error) {
    const detail = err.message.trim();
    return { code: 'INTERNAL', message: detail ? `${ERROR_MESSAGES.INTERNAL}（${detail}）` : ERROR_MESSAGES.INTERNAL };
  }
  if (typeof err === 'string') {
    return { code: 'INTERNAL', message: err };
  }
  return { code: 'INTERNAL', message: ERROR_MESSAGES.INTERNAL };
}
