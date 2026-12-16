/**
 * 页面主题（DSH 网页）与应用「顶栏」主题的同步规则。
 *
 * 纯函数模块：不 import React。供 BrowseScreen 与测试复用。
 */

export type PageColorScheme = 'dark' | 'light';

// 跟随系统 / 白天 / 夜间 的外观设置；storage 层见 state/types.ts。
export type ThemeModeLike = 'system' | 'light' | 'dark';

/**
 * 解析外观模式。system 时按系统色调（osScheme）解析；
 * 保持现有 null→dark 语义（osScheme 缺失/非 'light' → dark）。
 */
export function resolveSchemeForMode(
  mode: ThemeModeLike,
  osScheme: string | null | undefined,
): 'light' | 'dark' {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  return osScheme === 'light' ? 'light' : 'dark';
}

/**
 * 构造「强制 WebView 页面跟随 App 主题」的注入脚本（ES5 语法，不含 ES6 特性与模板字符串）。
 *
 * 脚本职责（幂等：重复注入只更新 scheme 并立即应用，不重复装 MutationObserver）：
 *   - html.style.colorScheme 与 html dataset.dsThemeSource = scheme；
 *   - body 存在时切换 data-ds-dark-theme（暗色加、亮色移除）；
 *   - 注入/更新 <style data-dsh-theme-preload>：html,body{background-color:<scheme 对应颜色>}
 *     （保留白屏修复的暗/亮预铺，按当前 scheme 决定颜色）；
 *   - 监听 html（style/data-ds-theme-source）与 body（data-ds-dark-theme）变化，
 *     若 DSH 改回则重新应用（比较后再写，避免自触发循环）；
 *   - body 未就绪时在 DOMContentLoaded 后再装观察器并应用；
 *   - 脚本自身不得抛异常、不读取页面内容、无网络副作用。
 *
 * 安全边界：不调用任何页面脚本、不 postMessage、不读取 DOM 文本内容。
 */
export function buildThemeForceScript(scheme: 'light' | 'dark'): string {
  const s = scheme === 'dark' ? 'dark' : 'light';
  const preloadColor = s === 'dark' ? '#0b0f14' : '#f2f5f9';
  return [
    '(function () {',
    '  var SCHEME = \'' + s + '\';',
    '  var PRELOAD_ATTR = \'data-dsh-theme-preload\';',
    '  var PRELOAD_COLOR = \'' + preloadColor + '\';',
    '  try {',
    '    function currentScheme() {',
    '      try {',
    '        var state = window.__dshPortalForceTheme;',
    '        if (state && (state.scheme === \'light\' || state.scheme === \'dark\')) return state.scheme;',
    '      } catch (e) {}',
    '      return SCHEME;',
    '    }',
    '    function apply() {',
    '      var scheme = currentScheme();',
    '      try {',
    '        var html = document.documentElement;',
    '        if (html) {',
    '          if (html.style.colorScheme !== scheme) html.style.colorScheme = scheme;',
    '          if (html.getAttribute(\'data-ds-theme-source\') !== scheme) {',
    '            try {',
    '              if (html.dataset) html.dataset.dsThemeSource = scheme;',
    '              else html.setAttribute(\'data-ds-theme-source\', scheme);',
    '            } catch (e) {',
    '              try { html.setAttribute(\'data-ds-theme-source\', scheme); } catch (e2) {}',
    '            }',
    '          }',
    '        }',
    '        var body = document.body;',
    '        if (body && body.hasAttribute) {',
    '          var hasDark = false;',
    '          try { hasDark = body.hasAttribute(\'data-ds-dark-theme\'); } catch (e) {}',
    '          if (scheme === \'dark\' && !hasDark) {',
    '            try { body.toggleAttribute(\'data-ds-dark-theme\', true); } catch (e) { try { body.setAttribute(\'data-ds-dark-theme\', \'1\'); } catch (e2) {} }',
    '          } else if (scheme === \'light\' && hasDark) {',
    '            try { body.toggleAttribute(\'data-ds-dark-theme\', false); } catch (e) { try { body.removeAttribute(\'data-ds-dark-theme\'); } catch (e2) {} }',
    '          }',
    '        }',
    '        var css = \'html,body{background-color:\' + PRELOAD_COLOR + \';}\';',
    '        var styleEl = null;',
    '        try { styleEl = document.querySelector(\'style[\' + PRELOAD_ATTR + \']\'); } catch (e) {}',
    '        if (!styleEl) {',
    '          if (document.createElement) {',
    '            styleEl = document.createElement(\'style\');',
    '            styleEl.setAttribute(PRELOAD_ATTR, \'1\');',
    '            styleEl.textContent = css;',
    '            var parent = document.head || document.documentElement;',
    '            if (parent && parent.appendChild) parent.appendChild(styleEl);',
    '          }',
    '        } else if (styleEl.textContent !== css) {',
    '          styleEl.textContent = css;',
    '        }',
    '      } catch (e) {}',
    '    }',
    '    function installObserver() {',
    '      try {',
    '        if (typeof MutationObserver !== \'function\') return null;',
    '        var observer = new MutationObserver(function () { apply(); });',
    '        if (document.documentElement) {',
    '          observer.observe(document.documentElement, { attributes: true, attributeFilter: [\'style\', \'data-ds-theme-source\'] });',
    '        }',
    '        return observer;',
    '      } catch (e) {',
    '        return null;',
    '      }',
    '    }',
    '    function installBodyObserver(state) {',
    '      try {',
    '        if (!state || !state.observer || state.bodyObserved) return;',
    '        if (!document.body) return;',
    '        state.observer.observe(document.body, { attributes: true, attributeFilter: [\'data-ds-dark-theme\'] });',
    '        state.bodyObserved = true;',
    '      } catch (e) {}',
    '    }',
    '    var state;',
    '    try { state = window.__dshPortalForceTheme; } catch (e) {}',
    '    if (state && state.observer) {',
    '      // 重复注入：只更新 scheme 并立即应用，不重复装 observer',
    '      try { state.scheme = SCHEME; } catch (e) {}',
    '      installBodyObserver(state);',
    '      apply();',
    '    } else {',
    '      var observer = installObserver();',
    '      var fresh = { scheme: SCHEME, observer: observer, bodyObserved: false };',
    '      try { window.__dshPortalForceTheme = fresh; } catch (e) {}',
    '      if (document.body) {',
    '        // body 已就绪：同步装 body observer，再应用',
    '        installBodyObserver(fresh);',
    '      } else {',
    '        // body 未就绪：DOMContentLoaded 后再装',
    '        try {',
    '          document.addEventListener(\'DOMContentLoaded\', function () {',
    '            installBodyObserver(fresh);',
    '            apply();',
    '          });',
    '        } catch (e) {}',
    '      }',
    '      apply();',
    '    }',
    '  } catch (e) {}',
    '})();',
  ].join('\n');
}

/**
 * 解析 WebView 上报的主题消息。
 * 形状：{type:'dsh-theme', scheme:'dark'|'light'}。
 * 非字符串输入、非法 JSON、未知 type、非法 scheme 一律返回 null，绝不抛异常。
 */
export function parseThemeMessage(raw: unknown): PageColorScheme | null {
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const msg = parsed as Record<string, unknown>;
  if (msg.type !== 'dsh-theme') return null;
  if (msg.scheme === 'dark' || msg.scheme === 'light') return msg.scheme;
  return null;
}

/**
 * 决定「顶栏 / 状态栏」是否为暗色。
 * page 非空时以页面上报为准；否则沿用现有语义（os !== 'light'，即 null/undefined 视为 dark）。
 */
export function resolveChromeScheme(page: PageColorScheme | null, os: string | null | undefined): boolean {
  if (page === 'dark') return true;
  if (page === 'light') return false;
  return os !== 'light';
}
