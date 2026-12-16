/**
 * reconnect 纯函数测试：退避序列、可重试/不可重试错误码、未知码、attempt 边界。
 */
import { describe, it, expect } from '@jest/globals';
import {
  MAX_AUTO_ATTEMPTS,
  nextDelayMs,
  isRetryableErrorCode,
  formatRetryNotice,
} from '../../src/lib/reconnect';

describe('reconnect 纯函数', () => {
  describe('MAX_AUTO_ATTEMPTS', () => {
    it('等于 8', () => {
      expect(MAX_AUTO_ATTEMPTS).toBe(8);
    });
  });

  describe('nextDelayMs（attempt 从 1 开始）', () => {
    it('第 1..8 次分别为 1000/2000/4000/8000/16000/30000/30000/30000 ms', () => {
      const expected = [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000];
      for (let i = 1; i <= MAX_AUTO_ATTEMPTS; i++) {
        expect(nextDelayMs(i)).toBe(expected[i - 1]);
      }
    });

    it('attempt 越界（<1 或 >MAX 或非整数）返回 30000', () => {
      expect(nextDelayMs(0)).toBe(30000);
      expect(nextDelayMs(-3)).toBe(30000);
      expect(nextDelayMs(MAX_AUTO_ATTEMPTS + 1)).toBe(30000);
      expect(nextDelayMs(100)).toBe(30000);
      expect(nextDelayMs(1.5)).toBe(30000);
      expect(nextDelayMs(NaN)).toBe(30000);
    });
  });

  describe('isRetryableErrorCode', () => {
    it('可重试：SSH_UNREACHABLE / FORWARD_FAILED / INTERNAL', () => {
      expect(isRetryableErrorCode('SSH_UNREACHABLE')).toBe(true);
      expect(isRetryableErrorCode('FORWARD_FAILED')).toBe(true);
      expect(isRetryableErrorCode('INTERNAL')).toBe(true);
    });

    it('不可重试：AUTH_FAILED / HOST_KEY_UNKNOWN / HOST_KEY_MISMATCH / INVALID_CONFIG / CANCELLED', () => {
      expect(isRetryableErrorCode('AUTH_FAILED')).toBe(false);
      expect(isRetryableErrorCode('HOST_KEY_UNKNOWN')).toBe(false);
      expect(isRetryableErrorCode('HOST_KEY_MISMATCH')).toBe(false);
      expect(isRetryableErrorCode('INVALID_CONFIG')).toBe(false);
      expect(isRetryableErrorCode('CANCELLED')).toBe(false);
    });

    it('未知码按不可重试处理', () => {
      expect(isRetryableErrorCode('SOMETHING_NEW')).toBe(false);
      expect(isRetryableErrorCode('')).toBe(false);
      expect(isRetryableErrorCode(null)).toBe(false);
      expect(isRetryableErrorCode(undefined)).toBe(false);
    });
  });

  describe('formatRetryNotice', () => {
    it('格式：第 n/8 次，Xs 后重试…', () => {
      expect(formatRetryNotice(1, 1000)).toBe('自动重连中：第 1/8 次，1s 后重试…');
      expect(formatRetryNotice(5, 16000)).toBe('自动重连中：第 5/8 次，16s 后重试…');
      expect(formatRetryNotice(8, 30000)).toBe('自动重连中：第 8/8 次，30s 后重试…');
    });
  });
});
