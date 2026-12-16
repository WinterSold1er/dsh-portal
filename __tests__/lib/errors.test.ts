import { describe, it, expect } from '@jest/globals';
import {
  errorMessageForCode,
  normalizeError,
  KNOWN_ERROR_CODES,
  ERROR_MESSAGES,
} from '../../src/lib/errors';

describe('errorMessageForCode', () => {
  it('覆盖固定错误码：AUTH_FAILED/SSH_UNREACHABLE/HOST_KEY_UNKNOWN/HOST_KEY_MISMATCH/FORWARD_FAILED/INVALID_CONFIG/INTERNAL', () => {
    for (const code of KNOWN_ERROR_CODES) {
      const msg = errorMessageForCode(code);
      expect(msg).toBeTruthy();
      expect(msg).not.toMatch(/^错误：/);
    }
  });

  it('每个固定码的中文提示非空', () => {
    expect(ERROR_MESSAGES.AUTH_FAILED).toContain('认证失败');
    expect(ERROR_MESSAGES.SSH_UNREACHABLE).toContain('SSH 不可达');
    expect(ERROR_MESSAGES.HOST_KEY_UNKNOWN).toContain('未知主机密钥');
    expect(ERROR_MESSAGES.HOST_KEY_MISMATCH).toContain('主机密钥');
    expect(ERROR_MESSAGES.FORWARD_FAILED).toContain('转发失败');
    expect(ERROR_MESSAGES.INVALID_CONFIG).toContain('配置不正确');
    expect(ERROR_MESSAGES.INTERNAL).toContain('内部错误');
  });

  it('未知码原样带出', () => {
    expect(errorMessageForCode('UNKNOWN_CODE')).toBe('错误：UNKNOWN_CODE');
  });

  it('空值返回未知错误', () => {
    expect(errorMessageForCode(null)).toBeTruthy();
    expect(errorMessageForCode(undefined)).toBeTruthy();
    expect(errorMessageForCode('')).toBeTruthy();
  });
});

describe('normalizeError', () => {
  it('带 code 的对象：映射中文且带原话详情', () => {
    const r = normalizeError({ code: 'AUTH_FAILED', message: 'bad password' });
    expect(r.code).toBe('AUTH_FAILED');
    expect(r.message).toContain('认证失败');
    expect(r.message).toContain('bad password');
  });

  it('带 code 但无 message：只返回中文', () => {
    const r = normalizeError({ code: 'FORWARD_FAILED' });
    expect(r.code).toBe('FORWARD_FAILED');
    expect(r.message).toBe(ERROR_MESSAGES.FORWARD_FAILED);
  });

  it('未知 code：降级为原码（不映射为 INTERNAL）', () => {
    const r = normalizeError({ code: 'SOMETHING_ELSE', message: 'x' });
    expect(r.code).toBe('SOMETHING_ELSE');
  });

  it('无 code → INTERNAL', () => {
    const r = normalizeError({ message: 'boom' });
    expect(r.code).toBe('INTERNAL');
    expect(r.message).toContain('boom');
  });

  it('Error 实例 → INTERNAL + 详情', () => {
    const r = normalizeError(new Error('disk full'));
    expect(r.code).toBe('INTERNAL');
    expect(r.message).toContain('disk full');
  });

  it('字符串 → INTERNAL', () => {
    const r = normalizeError('plain failure');
    expect(r.code).toBe('INTERNAL');
    expect(r.message).toBe('plain failure');
  });

  it('null/undefined/数字 → INTERNAL 中文', () => {
    expect(normalizeError(null).code).toBe('INTERNAL');
    expect(normalizeError(undefined).code).toBe('INTERNAL');
    expect(normalizeError(42).code).toBe('INTERNAL');
    expect(normalizeError(null).message).toBeTruthy();
  });
});
