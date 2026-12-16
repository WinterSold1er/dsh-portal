/**
 * 会话深链与「打开指定 DSH 会话」注入脚本的纯函数层。
 *
 * 背景（DSH Web 客户端事实）：
 * - DSH Web 没有浏览器 URL 路由，而是把当前选中会话持久化在
 *   localStorage key `dsh.sessions.current`（值形如 {"sessionId":"<id>"}）；
 *   启动/重载时读取该值并自动打开对应会话。
 * - 侧边栏会话行 DOM：`<div data-row-key="session:<sessionId>"
 *   aria-selected="true|false" ...>`，点击行即选中会话。
 *
 * 本模块提供：
 * 1. 深链 `dshportal://session/<sessionId>` 的解析/构造（sessionId URL encoding）；
 * 2. WebView 预注入脚本（injectedJavaScriptBeforeContentLoaded）：页面 JS 启动前
 *    写入 localStorage 选择目标会话；
 * 3. 页面加载后的兜底脚本：DOM 中找到会话行并点击（有限次重试）。
 *
 * 安全约束：
 * - sessionId 只接受 ^[A-Za-z0-9._:-]{1,200}$（防注入/异常长度）；
 * - 生成脚本一律 ES5 语法；id 通过 JSON.stringify 嵌入（保证转义），
 *   绝不拼接未转义原始 id；脚本全程 try/catch、不抛异常、不读 DOM 内容、
 *   无网络副作用；兜底脚本重试有界（避免无限定时器）。
 * - 解析函数对任何输入都返回 string | null，绝不抛异常。
 */

/** 合法 sessionId 字符集与长度上限（与深链 path segment / data-row-key 注入安全一致）。 */
export const SESSION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

/** 深链 scheme 与 host（AndroidManifest intent-filter 保持一致）。 */
export const SESSION_DEEPLINK_SCHEME = 'dshportal';
export const SESSION_DEEPLINK_HOST = 'session';

/** DSH 持久化当前会话选择的 localStorage key（DSH navigation persist 契约）。 */
const SESSION_STORAGE_KEY = 'dsh.sessions.current';

/** 兜底脚本的重试上限与间隔（有界，避免无限定时器/循环）。 */
const SELECT_MAX_ATTEMPTS = 20;
const SELECT_RETRY_INTERVAL_MS = 300;

/** 无效输入时返回的安全空脚本（ES5 IIFE，无副作用）。 */
const EMPTY_SCRIPT = '(function () {})();';

/**
 * sessionId 合法性：非空 string 且匹配 ^[A-Za-z0-9._:-]{1,200}$。
 * 非 string 输入（null/undefined/数字等）一律 false，绝不抛异常。
 * 类型守卫：返回 true 时调用方获得 string 窄化。
 */
export function isValidSessionId(id: string | null | undefined): id is string {
  return typeof id === 'string' && SESSION_ID_PATTERN.test(id);
}

/**
 * 解析深链 URL，返回合法 sessionId；任何不合法情形返回 null（绝不抛异常）。
 *
 * 只识别：scheme `dshportal` + host `session` + path 为单个非空 segment
 * （末尾 `/` 可接受，便于规范化）；segment 做 decodeURIComponent，
 * 解码异常/解码后非法/带 query/fragment/多余 path/其他 scheme/host 一律 null。
 */
export function parseSessionDeepLink(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  // dshportal://session/<segment>[/]——segment 内不允许 / ? #；query/fragment/多余 path 均不匹配。
  const m = /^dshportal:\/\/session\/([^/?#]*)(\/?)$/.exec(trimmed);
  if (!m) return null;
  const rawSegment = m[1];
  if (!rawSegment) return null; // dshportal://session/ 或 //session//：无 segment
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return null; // 非法百分号编码（如 %zz / 截断 %2）
  }
  if (!isValidSessionId(decoded)) return null;
  return decoded;
}

/**
 * 构造规范深链 URL：`dshportal://session/<encodeURIComponent(sessionId)>`。
 * sessionId 非法时抛 Error（调用方应使用已知合法 id；解析/校验入口已过滤）。
 * 与 parseSessionDeepLink 往返一致（decodeURIComponent 还原）。
 */
export function buildSessionDeepLink(sessionId: string): string {
  if (!isValidSessionId(sessionId)) {
    throw new Error('buildSessionDeepLink: sessionId 非法（仅允许 [A-Za-z0-9._:-]，长度 1–200）');
  }
  return (
    SESSION_DEEPLINK_SCHEME +
    '://' +
    SESSION_DEEPLINK_HOST +
    '/' +
    encodeURIComponent(sessionId)
  );
}

/**
 * 生成「页面 JS 启动前」预注入脚本（injectedJavaScriptBeforeContentLoaded）：
 * 合法 sessionId 时安全写入 localStorage['dsh.sessions.current'] =
 * JSON.stringify({sessionId})，DSH 启动时据此自动打开目标会话。
 *
 * - 值必须是 **字符串**（DSH 契约：localStorage['dsh.sessions.current'] 存
 *   JSON 字符串 {"sessionId":"<id>"}）：内层 JSON.stringify 生成值，外层
 *   JSON.stringify 把该值转成安全的 JS 字符串字面量（双重转义，杜绝注入）；
 * - setItem 包 try/catch（隐私模式/存储不可用不崩）；
 * - 非法/空 sessionId 返回安全空脚本，绝不生成任何代用脚本。
 */
export function buildSessionTargetScript(sessionId: string | null | undefined): string {
  if (!isValidSessionId(sessionId)) {
    return EMPTY_SCRIPT;
  }
  // 内层：{"sessionId":"<id>"}（JSON 值）；外层：把该值编码为 JS 字符串字面量。
  const payloadLiteral = JSON.stringify(JSON.stringify({ sessionId }));
  return [
    '(function () {',
    '  try {',
    '    localStorage.setItem(\'' + SESSION_STORAGE_KEY + '\', ' + payloadLiteral + ');',
    '  } catch (e) {}',
    '})();',
  ].join('\n');
}

/**
 * 生成「页面加载后」兜底脚本（onLoadEnd 经 injectJavaScript 注入）：
 * 用 document.querySelector('[data-row-key="session:<id>"]') 找会话行；
 * 行存在且 aria-selected !== 'true' 时 click()；未找到则有限次重试
 * （最多 SELECT_MAX_ATTEMPTS 次 × SELECT_RETRY_INTERVAL_MS，setTimeout 链）。
 *
 * - 已选中即停（不重复 click）；点击后即停；
 * - 全程 try/catch，querySelector/click/setTimeout 异常都不外抛；
 * - 非法/空 sessionId 返回安全空脚本。
 */
export function buildSessionSelectScript(sessionId: string | null | undefined): string {
  if (!isValidSessionId(sessionId)) {
    return EMPTY_SCRIPT;
  }
  const idLiteral = JSON.stringify(sessionId);
  return [
    '(function () {',
    '  var MAX_ATTEMPTS = ' + SELECT_MAX_ATTEMPTS + ';',
    '  var INTERVAL_MS = ' + SELECT_RETRY_INTERVAL_MS + ';',
    '  var attempt = 0;',
    '  var ROW_KEY = \'session:\' + ' + idLiteral + ';',
    '  function trySelect() {',
    '    try {',
    '      var row = document.querySelector(\'[data-row-key="\' + ROW_KEY + \'"]\');',
    '      if (row) {',
    '        if (row.getAttribute(\'aria-selected\') !== \'true\') {',
    '          row.click();',
    '        }',
    '        return;',
    '      }',
    '    } catch (e) {}',
    '    if (attempt >= MAX_ATTEMPTS) return;',
    '    attempt += 1;',
    '    try { setTimeout(trySelect, INTERVAL_MS); } catch (e) {}',
    '  }',
    '  trySelect();',
    '})();',
  ].join('\n');
}