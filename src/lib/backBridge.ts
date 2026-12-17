/**
 * DSH 插件「硬件返回键」桥接协议的纯函数层（不 import React，供 BrowseScreen 与测试复用）。
 *
 * 契约（DSH 插件侧暴露，App 侧对接）：
 * - DSH Web 页面暴露同步函数 `window.__DSH_BACK_BRIDGE__.handleBack(): boolean`；
 *   返回严格 true 表示已关闭一层 DSH 弹层，返回其他值/函数缺失/抛异常均视为未处理。
 * - App 侧硬件返回键把控制权交给页面：注入脚本调用 handleBack()，
 *   结果经 ReactNativeWebView.postMessage 回传，消息形状：
 *   { type: 'dsh-portal-back-result', requestId: <非负整数>, handled: <boolean> }。
 * - App 侧按 requestId 匹配在途请求；桥未消费（handled=false）、超时、桥缺失或注入
 *   失败时走回退（WebView goBack / 退出确认弹窗）。
 *
 * 安全约束：
 * - 生成脚本一律 ES5 语法（禁模板字符串/箭头函数/const/let），字符串拼接对齐 theme.ts；
 * - 脚本全程 try/catch、不向页面外抛异常；postMessage 缺失时静默跳过（App 超时兜底）；
 * - parseBackBridgeMessage 对任何输入返回对象或 null，绝不抛异常。
 */

/** WebView → App 的返回键结果消息 type（postMessage JSON 的判别字段）。 */
export const BACK_BRIDGE_MESSAGE_TYPE = 'dsh-portal-back-result';

/**
 * 桥结果等待超时（ms）：超时未收到匹配结果即走回退逻辑。
 * 桥调用是同步函数，正常回传在毫秒级；此值只需容忍消息通道抖动。
 */
export const BACK_BRIDGE_TIMEOUT_MS = 250;

/** 解析后的桥结果（parseBackBridgeMessage 的合法返回值）。 */
export interface BackBridgeResult {
  requestId: number;
  handled: boolean;
}

/** requestId 合法性：非负安全整数（与 parseBackBridgeMessage 的校验一致）。 */
function isNonNegativeSafeInteger(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

/**
 * 构造经 WebView.injectJavaScript 注入的「返回键桥调用」脚本（ES5 语法）。
 *
 * 脚本职责：
 * - try 内读取 window.__DSH_BACK_BRIDGE__，仅当 typeof handleBack === 'function' 时
 *   执行并取 `handleBack() === true`（严格 true 才算已消费）；任何异常 handled=false；
 * - 再 try 内若 ReactNativeWebView.postMessage 存在则上报
 *   {type, requestId, handled}；postMessage 缺失/抛错静默跳过（App 侧超时兜底）；
 * - 末尾输出 true（';true;'）抑制 Android WebView 的返回值警告。
 *
 * requestId 非非负安全整数时抛 Error（对齐 buildSessionDeepLink 的入口校验风格）。
 */
export function buildBackBridgeScript(requestId: number): string {
  if (!isNonNegativeSafeInteger(requestId)) {
    throw new Error('buildBackBridgeScript: requestId 必须为非负安全整数');
  }
  return [
    '(function () {',
    '  var handled = false;',
    '  try {',
    '    var bridge = window.__DSH_BACK_BRIDGE__;',
    '    if (bridge && typeof bridge.handleBack === \'function\') {',
    '      handled = (bridge.handleBack() === true);',
    '    }',
    '  } catch (e) {',
    '    handled = false;',
    '  }',
    '  try {',
    '    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === \'function\') {',
    '      window.ReactNativeWebView.postMessage(JSON.stringify({',
    '        type: \'' + BACK_BRIDGE_MESSAGE_TYPE + '\',',
    '        requestId: ' + String(requestId) + ',',
    '        handled: handled',
    '      }));',
    '    }',
    '  } catch (e) {}',
    '})();true;',
  ].join('\n');
}

/**
 * 解析 WebView postMessage 上报的返回键结果（event.nativeEvent.data）。
 *
 * 仅接受：JSON 字符串、解析为普通对象、type === 'dsh-portal-back-result'、
 * requestId 为非负安全整数、handled 为 boolean。多余字段容忍。
 * 非字符串/非法 JSON/数组/字段非法一律返回 null，绝不抛异常。
 */
export function parseBackBridgeMessage(data: unknown): BackBridgeResult | null {
  if (typeof data !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const msg = parsed as Record<string, unknown>;
  if (msg.type !== BACK_BRIDGE_MESSAGE_TYPE) return null;
  if (!isNonNegativeSafeInteger(msg.requestId)) return null;
  if (typeof msg.handled !== 'boolean') return null;
  return {
    requestId: msg.requestId,
    handled: msg.handled,
  };
}