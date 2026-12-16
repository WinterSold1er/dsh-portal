/**
 * 主题同步规则：parseThemeMessage（WebView 上报解析）与 resolveChromeScheme（页面优先、系统兜底）。
 */
import { describe, it, expect } from '@jest/globals';
import { parseThemeMessage, resolveChromeScheme, resolveSchemeForMode, buildThemeForceScript } from '../../src/lib/theme';

describe('parseThemeMessage', () => {
  it('合法 dark/light 消息解析成功', () => {
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":"dark"}')).toBe('dark');
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":"light"}')).toBe('light');
  });

  it('额外字段照常解析（只校验 type 与 scheme）', () => {
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":"dark","source":"test"}')).toBe('dark');
  });

  it('坏 JSON 返回 null（不抛异常）', () => {
    expect(parseThemeMessage('not json')).toBeNull();
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":"dark"')).toBeNull();
    expect(parseThemeMessage('')).toBeNull();
  });

  it('未知 type 返回 null', () => {
    expect(parseThemeMessage('{"type":"other","scheme":"dark"}')).toBeNull();
    expect(parseThemeMessage('{"scheme":"dark"}')).toBeNull();
    expect(parseThemeMessage('{"type":"dsh-theme"}')).toBeNull();
  });

  it('非法 scheme 返回 null（严格匹配，不容许前后空格）', () => {
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":"blue"}')).toBeNull();
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":"dark "}')).toBeNull();
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":"DARK"}')).toBeNull();
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":""}')).toBeNull();
    expect(parseThemeMessage('{"type":"dsh-theme","scheme":null}')).toBeNull();
  });

  it('非字符串输入返回 null', () => {
    expect(parseThemeMessage(null)).toBeNull();
    expect(parseThemeMessage(undefined)).toBeNull();
    expect(parseThemeMessage(42)).toBeNull();
    expect(parseThemeMessage(true)).toBeNull();
    expect(parseThemeMessage({ type: 'dsh-theme', scheme: 'dark' })).toBeNull();
    expect(parseThemeMessage(['dark'])).toBeNull();
  });

  it('JSON 为非对象会一律返回 null', () => {
    expect(parseThemeMessage('null')).toBeNull();
    expect(parseThemeMessage('123')).toBeNull();
    expect(parseThemeMessage('true')).toBeNull();
    expect(parseThemeMessage('"dsh-theme"')).toBeNull();
    expect(parseThemeMessage('["dsh-theme"]')).toBeNull();
  });
});

describe('resolveChromeScheme', () => {
  it('页面上报优先于系统（全组合）', () => {
    expect(resolveChromeScheme('dark', 'dark')).toBe(true);
    expect(resolveChromeScheme('dark', 'light')).toBe(true);
    expect(resolveChromeScheme('light', 'dark')).toBe(false);
    expect(resolveChromeScheme('light', 'light')).toBe(false);
    expect(resolveChromeScheme('dark', null)).toBe(true);
    expect(resolveChromeScheme('light', null)).toBe(false);
  });

  it('无上报时回退系统语义（os !== "light" → dark）', () => {
    expect(resolveChromeScheme(null, 'dark')).toBe(true);
    expect(resolveChromeScheme(null, 'light')).toBe(false);
    expect(resolveChromeScheme(null, null)).toBe(true);
    expect(resolveChromeScheme(null, undefined)).toBe(true);
    expect(resolveChromeScheme(null, '')).toBe(true);
  });
});

describe('resolveSchemeForMode', () => {
  it('light 模式始终为 light（无论系统）', () => {
    expect(resolveSchemeForMode('light', 'dark')).toBe('light');
    expect(resolveSchemeForMode('light', 'light')).toBe('light');
    expect(resolveSchemeForMode('light', null)).toBe('light');
    expect(resolveSchemeForMode('light', undefined)).toBe('light');
  });

  it('dark 模式始终为 dark（无论系统）', () => {
    expect(resolveSchemeForMode('dark', 'light')).toBe('dark');
    expect(resolveSchemeForMode('dark', 'dark')).toBe('dark');
    expect(resolveSchemeForMode('dark', null)).toBe('dark');
    expect(resolveSchemeForMode('dark', undefined)).toBe('dark');
  });

  it('system 模式按系统解析（osScheme === "light" → light，其余 → dark）', () => {
    expect(resolveSchemeForMode('system', 'light')).toBe('light');
    expect(resolveSchemeForMode('system', 'dark')).toBe('dark');
    expect(resolveSchemeForMode('system', null)).toBe('dark');
    expect(resolveSchemeForMode('system', undefined)).toBe('dark');
    expect(resolveSchemeForMode('system', '')).toBe('dark');
    expect(resolveSchemeForMode('system', 'anything-else')).toBe('dark');
  });
});

describe('buildThemeForceScript', () => {
  it('dark：设置 colorScheme/data-ds-theme-source/data-ds-dark-theme，预铺暗色 #0b0f14', () => {
    const script = buildThemeForceScript('dark');
    expect(script).toContain('colorScheme');
    expect(script).toContain('data-ds-theme-source');
    expect(script).toContain('data-ds-dark-theme');
    expect(script).toContain('data-dsh-theme-preload');
    expect(script).toContain('#0b0f14');
    expect(script).not.toContain('#f2f5f9');
  });

  it('light：设置 colorScheme/data-ds-theme-source，移除 data-ds-dark-theme，预铺亮色 #f2f5f9', () => {
    const script = buildThemeForceScript('light');
    expect(script).toContain('colorScheme');
    expect(script).toContain('data-ds-theme-source');
    expect(script).toContain('data-ds-dark-theme');
    expect(script).toContain('data-dsh-theme-preload');
    expect(script).toContain('#f2f5f9');
    expect(script).not.toContain('#0b0f14');
  });

  it('脚本只包含 force 逻辑：无页面消息上报、无网络/外部副作用', () => {
    for (const scheme of ['dark', 'light'] as const) {
      const script = buildThemeForceScript(scheme);
      expect(script).not.toContain('ReactNativeWebView');
      expect(script).not.toContain('postMessage');
      expect(script).not.toContain('fetch(');
      expect(script).not.toContain('XMLHttpRequest');
      expect(script).not.toContain('eval(');
      expect(script).not.toContain('import(');
      expect(script).not.toContain('require(');
    }
  });

  it('脚本幂等：包含 __dshPortalForceTheme 状态与 DOMContentLoaded 兜底', () => {
    const script = buildThemeForceScript('dark');
    expect(script).toContain('__dshPortalForceTheme');
    expect(script).toContain('DOMContentLoaded');
    expect(script).toContain('MutationObserver');
  });

  it('body 存在时才切换 data-ds-dark-theme，未就绪时延后', () => {
    const script = buildThemeForceScript('dark');
    expect(script).toContain('document.body');
    expect(script).toContain('toggleAttribute');
  });
});
