/**
 * 自动重连（SSH 隧道）的纯函数 —— 无 React、无原生副作用。
 *
 * 设计：
 * - 退避序列：第 1..8 次尝试分别等待 1000/2000/4000/8000/16000/30000/30000/30000 ms。
 * - attempt 从 1 开始；越界（<1 或 >MAX_AUTO_ATTEMPTS）一律返回 30000 ms（与第 6 次及以后相同），
 *   由调用方负责不再排程（尝试上限在 App 状态机里强制）。
 * - isRetryableErrorCode：可重试码 → true，其余一律 false。未知码按不可重试处理
 *   （宁可停手也不空转；错误码集合见 src/lib/errors.ts KNOWN_ERROR_CODES）。
 */

export const MAX_AUTO_ATTEMPTS = 8;

/** 第 1..8 次尝试的等待时长（ms）。 */
const BACKOFF_DELAYS_MS = [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000] as const;

/** attempt 从 1 开始；越界返回 30000（与后半段一致）。 */
export function nextDelayMs(attempt: number): number {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > MAX_AUTO_ATTEMPTS) {
    return 30000;
  }
  return BACKOFF_DELAYS_MS[attempt - 1];
}

/** 可重试错误码：SSH 不可达、端口转发失败、内部错误（不含配置/鉴权等不可修复的错误）。 */
const RETRYABLE_CODES = new Set(['SSH_UNREACHABLE', 'FORWARD_FAILED', 'INTERNAL']);

/**
 * 不可重试错误码：认证失败、未知主机密钥、主机密钥不匹配、配置无效、用户取消。
 * 这些错误重试不会成功，立即停止自动重连（错误照旧展示，由调用方决定如何渲染）。
 * 未知码（不在任何集合内）按不可重试处理，便于测试与实现共同守住「宁可停手」的安全边界。
 */
const NON_RETRYABLE_CODES = new Set([
  'AUTH_FAILED',
  'HOST_KEY_UNKNOWN',
  'HOST_KEY_MISMATCH',
  'INVALID_CONFIG',
  'CANCELLED',
]);

export function isRetryableErrorCode(code: string | null | undefined): boolean {
  if (!code) return false;
  if (RETRYABLE_CODES.has(code)) return true;
  if (NON_RETRYABLE_CODES.has(code)) return false;
  // 未知码：按不可重试处理
  return false;
}

/** 生成 UI 文案：「自动重连中：第 n/8 次，Xs 后重试…」。 */
export function formatRetryNotice(attempt: number, delayMs: number): string {
  return `自动重连中：第 ${attempt}/${MAX_AUTO_ATTEMPTS} 次，${Math.round(delayMs / 1000)}s 后重试…`;
}
