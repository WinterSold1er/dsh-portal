import React, {useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import {WebView, WebViewNavigation} from 'react-native-webview';
import {TunnelStatus} from '../native/tunnel';
import {isAllowedNavigationUrl} from '../lib/url';
import {errorMessageForCode} from '../lib/errors';
import {buildThemeForceScript, resolveSchemeForMode} from '../lib/theme';
import {
  buildSessionSelectScript,
  buildSessionTargetScript,
  isValidSessionId,
} from '../lib/sessionDeepLink';
import {
  BACK_BRIDGE_TIMEOUT_MS,
  buildBackBridgeScript,
  parseBackBridgeMessage,
} from '../lib/backBridge';
import type {ThemeMode} from '../state/types';

/** 待打开的会话目标（App 侧深链/通知点击产生；requestId 单调递增用于去重）。 */
export interface SessionTarget {
  sessionId: string;
  requestId: number;
}

export interface BrowseScreenProps {
  url: string | null;
  themeMode: ThemeMode;
  status: TunnelStatus | null;
  mode: 'direct' | 'tunnel' | null;
  /** 递增以强制 WebView 全量重载 */
  reloadKey: number;
  foregroundPromptVisible: boolean;
  reconnectPending: boolean;
  connectError: string | null;
  onBack: () => void;
  onSettings: () => void;
  onDisconnect: () => void;
  onReconnect: () => void;
  /** 会话目标（可选；不传时行为与旧版完全一致）。按 requestId 去重消费。 */
  sessionTarget?: SessionTarget | null;
  /** 目标已应用（WebView 已按目标重新挂载）时回调，App 按 requestId 清除 pending。 */
  onSessionTargetApplied?: (requestId: number) => void;
}

// 注入到 WebView 的主题强制脚本（由 buildThemeForceScript 生成；ES5 语法，不含 ES6 特性与模板字符串）。
// 单向设置 html.style.colorScheme、html[data-ds-theme-source]、body[data-ds-dark-theme] 并预铺 <style data-dsh-theme-preload>；
// 内部 MutationObserver 在属性被页面改回时重新应用（比较后再写防自触发循环），重复注入幂等（只更新 scheme 不重复装 observer）。
// 安全边界：不 postMessage、不读取页面内容；WebView 的 onMessage 仅处理硬件返回桥消息（__DSH_BACK_BRIDGE__）。


const DARK = {
  bg: '#0b0f14',
  card: '#151c24',
  border: '#2a3542',
  text: '#e8edf3',
  sub: '#9aa7b5',
  accent: '#4da6ff',
  danger: '#ff6464',
  warn: '#fbbf24',
};

const LIGHT = {
  bg: '#f2f5f9',
  card: '#ffffff',
  border: '#d7dee6',
  text: '#1a2330',
  sub: '#5c6b7d',
  accent: '#0b6bcb',
  danger: '#d92d20',
  warn: '#b45309',
};

function schemeOf(url: string): string {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(url.trim());
  return m ? m[1] : '(unknown)';
}

/** 从 URL 提取规范化的 origin（scheme://authority），用于同源检查。失败返回 null。 */
function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^(https?):\/\/([^/?#]+)/i.exec(url.trim());
  if (!m) return null;
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}`;
}

/**
 * 加载成功确认的延迟（ms）。
 * Android 主文档网络失败的真实事件顺序是 onLoadStart → onLoadEnd(finish) → onError →
 * onLoadEnd(finish 再次)：RNCWebViewClient.onReceivedError 先 emitFinishEvent 再派发
 * error 事件（JS 侧约定 finish 先于 error），WebViewShared.onLoadingError 在 onError 之后
 * 还会再调一次 onLoadEnd。因此 onLoadEnd 时刻无法同步判定成功/失败：会话目标的清理必须
 * 延迟到 error 事件有机会送达之后（代际守卫 + 卸载清理，见 scheduleTargetConfirm）。
 */
const SESSION_TARGET_CONFIRM_DELAY_MS = 50;

export default function BrowseScreen({
  url,
  themeMode,
  status,
  mode,
  reloadKey,
  foregroundPromptVisible,
  reconnectPending,
  connectError,
  onBack,
  onSettings,
  onDisconnect,
  onReconnect,
  sessionTarget,
  onSessionTargetApplied,
}: BrowseScreenProps) {
  const osScheme = useColorScheme();
  // 外观模式由 App 传入（跟随系统/白天/夜间）；system 时回退系统色调
  const scheme = resolveSchemeForMode(themeMode, osScheme);
  const isDark = scheme === 'dark';
  const theme = isDark ? DARK : LIGHT;
  // 强制注入脚本（幂等；重复调用只更新 scheme 并立即应用）
  const themeScript = buildThemeForceScript(scheme);

  const webViewRef = useRef<WebView>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [crashed, setCrashed] = useState(false);
  const [interceptMessage, setInterceptMessage] = useState<string | null>(null);
  const [httpNotice, setHttpNotice] = useState<string | null>(null);
  // WebView 主文档首帧加载完成（onLoadEnd）后才置 true；url/reloadKey 变化时置 false
  const [webviewReady, setWebviewReady] = useState(false);
  // 当前主文档 URL（随导航更新，用于区分主文档失败与子资源失败）
  const currentUrlRef = useRef<string | null>(url);

  // ── 会话目标应用（深链/通知点击 → 打开对应 DSH 会话） ──
  // injectedSessionId：本轮 WebView 挂载要预注入 localStorage 选择的会话 id
  //   （确认加载成功后清空——后续手动重载不再被旧目标覆盖；加载失败保留，重试仍能应用。
  //   初始挂载即已有目标（连接页 pending 后进入浏览页）时首帧直接注入，不多余空载重挂载）。
  // sessionReloadNonce：新目标到达时递增 → WebView key 变化 → 以同一 URL 重新挂载加载。
  const [injectedSessionId, setInjectedSessionId] = useState<string | null>(() => {
    const initial = sessionTarget;
    return initial && isValidSessionId(initial.sessionId) ? initial.sessionId : null;
  });
  const [sessionReloadNonce, setSessionReloadNonce] = useState(0);
  // 已消费的 target requestId（去重：同一 target 不重复应用；App 清除后重跑 effect 也安全）
  const appliedTargetRequestRef = useRef(sessionTarget?.requestId ?? 0);
  // 首帧预注入的 requestId：effect 再遇同一 requestId 时只通知 App 清 pending 一次（不重挂载、不重复回调）
  const firstFrameTargetRequestRef = useRef<number | null>(
    sessionTarget?.requestId ?? null,
  );

  // ── 加载成功/失败确认（M1：失败路径事件顺序 finish → error 导致 onLoadEnd 早于 onError） ──
  // loadGenRef：加载代际，onLoadStart 递增；onError 把当前代际标记为失败；
  // onLoadEnd 不立即清理目标，而是延迟确认——只有「代际未变且本代际未记录失败」才清理。
  const loadGenRef = useRef(0);
  const failedGenRef = useRef<number | null>(null);
  const targetConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const clearTargetConfirmTimer = () => {
    if (targetConfirmTimerRef.current != null) {
      clearTimeout(targetConfirmTimerRef.current);
      targetConfirmTimerRef.current = null;
    }
  };

  // ── 退出确认弹窗 + 硬件返回键 DSH 桥接 ──
  // 硬件返回回调以 deps [] 注册（handler 引用稳定，避免随状态变化反复摘挂监听），
  // 因此所有可变状态经 ref 读取，杜绝闭包过期值。
  const [exitDialogVisible, setExitDialogVisible] = useState(false);
  // WebView 历史记录可用性镜像（onNavigationStateChange 同步）：返回键回退决策
  // 与超时回调都读此 ref，不用 state 闭包值（handler 引用稳定，state 已无渲染消费方）
  const canGoBackRef = useRef(false);
  const exitDialogVisibleRef = useRef(false);
  // 返回桥：requestId 单调递增（忽略迟到/过期消息）；pending 记录在途请求；
  // 计时器超时兜底（桥无响应时走回退）。
  const backRequestSeqRef = useRef(0);
  const pendingBackRequestRef = useRef<number | null>(null);
  const backBridgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearPendingBackRequest = () => {
    pendingBackRequestRef.current = null;
    if (backBridgeTimerRef.current != null) {
      clearTimeout(backBridgeTimerRef.current);
      backBridgeTimerRef.current = null;
    }
  };

  const closeExitDialog = () => {
    exitDialogVisibleRef.current = false;
    setExitDialogVisible(false);
  };

  const openExitDialog = () => {
    if (!mountedRef.current) return;
    exitDialogVisibleRef.current = true;
    setExitDialogVisible(true);
  };

  // 回退逻辑：有历史记录且 WebView 可用则 goBack；否则弹退出确认
  //（WebView 已卸载/不可用时视同不可后退，弹窗给用户出路）。
  const fallbackHandleBack = () => {
    if (!mountedRef.current) return;
    if (canGoBackRef.current && webViewRef.current) {
      webViewRef.current.goBack();
    } else {
      openExitDialog();
    }
  };

  // 卸载：清理在途确认定时器（防止卸载后 setState / 定时器泄漏）
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTargetConfirmTimer();
      clearPendingBackRequest();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    currentUrlRef.current = url;
  }, [url]);

  // 页面变化（新 url / 强制重载）时清错误页/崩溃状态，
  // 使重连成功后 WebView 正常显示而不是停在「页面无法加载」
  useEffect(() => {
    setLoadError(null);
    setCrashed(false);
    setHttpNotice(null);
    setInterceptMessage(null);
    setWebviewReady(false);
  }, [url, reloadKey]);

  // WebView key 变化（url / 强制重载 / 会话重挂载）：清理在途返回请求与超时计时器
  // （防止旧页面上的迟到结果在新页面触发回退）；同时重置 canGoBack——重挂载后
  // 新页面历史未知，防止旧值误调 goBack。卸载时的清理由卸载 effect 承担。
  useEffect(() => {
    clearPendingBackRequest();
    canGoBackRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, reloadKey, sessionReloadNonce]);

  // 新会话目标（按 requestId 去重）两条路径：
  // a) 初始挂载即已有目标：首帧 state 已预注入（不重挂载），这里只通知 App 清 pending 一次；
  // b) 后到达的目标：重置页面状态并重新挂载 WebView（key 含 nonce），预注入会话选择脚本。
  // App 清除 sessionTarget 后本 effect 以 null 重跑并立即返回，不会二次应用。
  useEffect(() => {
    const target = sessionTarget;
    if (!target) return;
    if (target.requestId === appliedTargetRequestRef.current) {
      // 首帧预注入的初始目标：只需通知 App 清除 pending（不重挂载、不重复回调）
      if (firstFrameTargetRequestRef.current === target.requestId) {
        firstFrameTargetRequestRef.current = null;
        onSessionTargetApplied?.(target.requestId);
      }
      return;
    }
    appliedTargetRequestRef.current = target.requestId;
    firstFrameTargetRequestRef.current = null;
    setLoadError(null);
    setCrashed(false);
    setHttpNotice(null);
    setInterceptMessage(null);
    setWebviewReady(false);
    // 新目标：旧代际的确认定时器与失败标记作废（新 WebView 将以 onLoadStart 开启新代际；
    // 代际递增同时使任何在途的旧确认回调失效——它绝不清理新目标/新加载）
    clearTargetConfirmTimer();
    loadGenRef.current += 1;
    failedGenRef.current = null;
    setInjectedSessionId(isValidSessionId(target.sessionId) ? target.sessionId : null);
    setSessionReloadNonce((n) => n + 1);
    onSessionTargetApplied?.(target.requestId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionTarget]);

  // WebView 内部导航状态
  useEffect(() => {
    const t = setTimeout(() => setInterceptMessage(null), 4000);
    return () => clearTimeout(t);
  }, [interceptMessage]);

  // HTTP 提示条自动消失（与拦截提示条同样的 4 秒自动消失）
  useEffect(() => {
    if (!httpNotice) return;
    const t = setTimeout(() => setHttpNotice(null), 4000);
    return () => clearTimeout(t);
  }, [httpNotice]);

  // 延迟确认加载成功：仅当「本代际仍是当前代际且未记录主文档失败」时清理会话目标。
  // 延迟保证 error 事件有机会先送达（Android finish 先于 error，但两者由同一原生调用
  // 连续入队，确认定时器在两者都被处理之后才运行）；代际守卫 + 卸载清理保证在途的
  // 旧确认绝不清理新加载/新目标。失败代际的确认运行后直接返回——目标保留，重试仍能注入。
  const scheduleTargetConfirm = () => {
    const gen = loadGenRef.current;
    clearTargetConfirmTimer();
    targetConfirmTimerRef.current = setTimeout(() => {
      targetConfirmTimerRef.current = null;
      if (!mountedRef.current) return;
      if (loadGenRef.current !== gen) return; // 新加载已开始：旧确认作废（新代际 onLoadEnd 会再确认）
      if (failedGenRef.current != null) return; // 本代际主文档失败：保留目标供重试应用
      setInjectedSessionId(null);
    }, SESSION_TARGET_CONFIRM_DELAY_MS);
  };

  // 外观模式变化（含跟随系统跟随系统色调变化）时，即时重应用注入脚本；
  // WebView 未就绪/不可用时忽略
  useEffect(() => {
    try {
      const r = webViewRef.current?.injectJavaScript(themeScript + ';true;') as Promise<unknown> | undefined;
      if (r && typeof (r as Promise<unknown>).catch === 'function') {
        (r as Promise<unknown>).catch(() => {});
      }
    } catch { /* WebView 未就绪：忽略 */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheme]);

  // Android 返回键：优先转发给 DSH 页面返回桥（window.__DSH_BACK_BRIDGE__.handleBack），
  // 桥确认已关闭一层弹层（handled=true）则无动作；桥报告未消费（handled=false）、
  // 超时、桥缺失或注入失败时回退：有历史 goBack，否则弹自定义退出确认弹窗。
  // 回调始终消费事件（return true）；连按期间只保留一个在途请求。
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // 退出确认弹窗已显示：硬件返回只关弹窗（不触发返回连接页）
      if (exitDialogVisibleRef.current) {
        closeExitDialog();
        return true;
      }
      // 已有在途桥请求：忽略重复返回（避免连按多次注入/多次弹窗）
      if (pendingBackRequestRef.current != null) {
        return true;
      }
      const webView = webViewRef.current;
      if (!webView) {
        // WebView 不可用（未挂载/已卸载）：立即走回退
        fallbackHandleBack();
        return true;
      }
      const requestId = backRequestSeqRef.current + 1;
      backRequestSeqRef.current = requestId;
      pendingBackRequestRef.current = requestId;
      // 超时兜底：先清 pending（迟到的结果不会再触发回退），再走回退
      backBridgeTimerRef.current = setTimeout(() => {
        backBridgeTimerRef.current = null;
        if (pendingBackRequestRef.current !== requestId) return;
        clearPendingBackRequest();
        fallbackHandleBack();
      }, BACK_BRIDGE_TIMEOUT_MS);
      try {
        const injected = webView.injectJavaScript(
          buildBackBridgeScript(requestId),
        ) as Promise<unknown> | undefined;
        // 部分环境 injectJavaScript 返回 rejected Promise：同样走回退
        if (injected && typeof injected.catch === 'function') {
          injected.catch(() => {
            if (pendingBackRequestRef.current !== requestId) return;
            clearPendingBackRequest();
            fallbackHandleBack();
          });
        }
      } catch {
        clearPendingBackRequest();
        fallbackHandleBack();
      }
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 返回桥结果上报（WebView onMessage）：仅消费当前在途 requestId 的匹配消息；
  // 非桥消息/非法 JSON/过期或重载残留的 requestId 一律忽略。
  const handleWebViewMessage = (event: {nativeEvent?: {data?: unknown}}) => {
    const pendingId = pendingBackRequestRef.current;
    if (pendingId == null) return;
    const result = parseBackBridgeMessage(event?.nativeEvent?.data);
    if (!result || result.requestId !== pendingId) return;
    clearPendingBackRequest();
    if (!mountedRef.current) return;
    if (result.handled) return; // DSH 已关闭一层弹层：App 无需任何动作
    fallbackHandleBack();
  };

  const handleShouldStartLoad = (event: WebViewNavigation) => {
    const reqUrl = event?.url ?? '';
    // about:blank 放行（WebView 内部初始页，不计入业务导航）
    if (/^about:blank/i.test(reqUrl.trim())) return true;
    if (!isAllowedNavigationUrl(reqUrl)) {
      const scheme = schemeOf(reqUrl);
      setInterceptMessage(
        `已拦截非 http/https 链接（${scheme}），仅允许 http/https`,
      );
      return false;
    }
    // 同源导航（与当前服务器 origin 相同，含 token 登录后的同源跳转）放行
    const allowedOrigin = originOf(url);
    if (allowedOrigin && originOf(reqUrl) === allowedOrigin) return true;
    // 其他 http(s) 外链：交给系统浏览器，不在 WebView 内打开
    setInterceptMessage('已交给系统浏览器打开外部链接');
    Linking.openURL(reqUrl).catch(() => {});
    return false;
  };

  const statusText =
    mode === 'direct'
      ? '直连模式'
      : status
      ? {
          idle: '未连接',
          connecting: '连接中…',
          connected: '已连接',
          error: '错误',
        }[status.state] ?? '未连接'
      : '未连接';
  const isConnected = mode === 'direct' || status?.state === 'connected';

  const localPortText =
    mode === 'tunnel' && status && status.localPort != null
      ? `本地端口 ${status.localPort}`
      : mode === 'tunnel' && isConnected
      ? '端口未知'
      : '';

  const needsRetry = loadError !== null || crashed;

  // 内容加载前注入脚本：主题脚本 +（存在会话目标时）localStorage 会话选择脚本
  // （buildSessionTargetScript 对非法 id 返回安全空脚本；无目标时保持纯主题脚本）。
  const beforeContentLoadedScript = injectedSessionId
    ? themeScript + '\n' + buildSessionTargetScript(injectedSessionId)
    : themeScript;

  return (
    <View style={[styles.container, {backgroundColor: theme.bg}]}>
      {/* 顶部状态条 */}
      <View
        testID="status-bar"
        nativeID="status-bar"
        style={[
          styles.statusBar,
          {backgroundColor: theme.card, borderColor: theme.border},
        ]}>
        <View style={{flexShrink: 1}}>
          <Text
            style={{
              color: isConnected ? theme.text : theme.sub,
              fontSize: 14,
              fontWeight: '700',
            }}>
            {statusText}
            {localPortText ? ` · ${localPortText}` : ''}
          </Text>
          {status?.errorCode ? (
            <Text style={{color: theme.danger, fontSize: 12}}>
              {errorMessageForCode(status.errorCode)}
            </Text>
          ) : null}
        </View>
        <View style={styles.statusButtons}>
          <Pressable
            testID="status-settings"
            nativeID="status-settings"
            accessibilityRole="button"
            accessibilityLabel="设置"
            onPress={onSettings}
            style={[styles.statusButton, {borderColor: theme.border}]}>
            <Text
              style={{color: theme.accent, fontSize: 13, fontWeight: '600'}}>
              设置
            </Text>
          </Pressable>
          <Pressable
            testID="status-reload"
            nativeID="status-reload"
            accessibilityRole="button"
            accessibilityLabel="重载"
            onPress={() => webViewRef.current?.reload()}
            style={[styles.statusButton, {borderColor: theme.border}]}>
            <Text
              style={{color: theme.accent, fontSize: 13, fontWeight: '600'}}>
              重载
            </Text>
          </Pressable>
          <Pressable
            testID="status-disconnect"
            nativeID="status-disconnect"
            accessibilityRole="button"
            accessibilityLabel="断开"
            onPress={onDisconnect}
            style={[styles.statusButton, {borderColor: theme.danger}]}>
            <Text
              style={{color: theme.danger, fontSize: 13, fontWeight: '600'}}>
              断开
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 回前台提示重连 */}
      {foregroundPromptVisible ? (
        <View
          style={[
            styles.promptCard,
            {backgroundColor: theme.card, borderColor: theme.border},
          ]}>
          <Text style={{color: theme.text, fontSize: 13, fontWeight: '600'}}>
            隧道已断开
          </Text>
          <Text style={{color: theme.sub, fontSize: 12, marginTop: 4}}>
            {connectError ?? '点击重连，重新建立 SSH 隧道并加载页面。'}
          </Text>
          <Pressable
            testID="reconnect-button"
            nativeID="reconnect-button"
            accessibilityRole="button"
            accessibilityLabel="重连"
            disabled={reconnectPending}
            onPress={onReconnect}
            style={[
              styles.reconnectButton,
              {backgroundColor: reconnectPending ? theme.border : theme.accent},
            ]}>
            <Text style={{color: '#fff', fontSize: 14, fontWeight: '700'}}>
              {reconnectPending ? '重连中…' : '重连'}
            </Text>
          </Pressable>
        </View>
      ) : null}

      {/* 拦截提示条 */}
      {interceptMessage ? (
        <View
          style={[
            styles.interceptBar,
            {backgroundColor: theme.card, borderColor: theme.border},
          ]}>
          <Text style={{color: theme.warn, fontSize: 12}}>
            {interceptMessage}
          </Text>
        </View>
      ) : null}

      {/* 非阻断 HTTP 提示条（不覆盖 WebView、不阻止交互） */}
      {httpNotice ? (
        <View
          testID="http-error-notice"
          nativeID="http-error-notice"
          style={[
            styles.interceptBar,
            {backgroundColor: theme.card, borderColor: theme.border},
          ]}>
          <Text style={{color: theme.sub, fontSize: 12}}>{httpNotice}</Text>
        </View>
      ) : null}

      {/* 主体：WebView 或错误页 */}
      {url && !needsRetry ? (
        <View style={styles.webviewWrap}>
          <WebView
            testID="webview"
            nativeID="webview"
            ref={webViewRef}
            key={`${reloadKey}:${sessionReloadNonce}`}
            source={{uri: url}}
            containerStyle={{backgroundColor: theme.bg}}
            style={{backgroundColor: theme.bg, opacity: webviewReady ? 1 : 0}}
            // 抑制 react-native-webview 默认白色 loading 遮罩（整轮加载期间都会显示白底）
            renderLoading={() => <View />}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled={false}
            allowFileAccess={false}
            allowUniversalAccessFromFileURLs={false}
            setSupportMultipleWindows={false}
            javaScriptCanOpenWindowsAutomatically={false}
            injectedJavaScriptBeforeContentLoaded={beforeContentLoadedScript}
            onNavigationStateChange={(nav: WebViewNavigation) => {
              canGoBackRef.current = nav.canGoBack ?? false;
              if (nav.url) currentUrlRef.current = nav.url;
            }}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
            onMessage={handleWebViewMessage}
            onLoadStart={() => {
              // 新加载代际：清除上一代际的失败标记与在途确认定时器
              // （旧代际的确认回调即使已入队也会被代际守卫拒绝）。
              loadGenRef.current += 1;
              failedGenRef.current = null;
              clearTargetConfirmTimer();
            }}
            onError={(event: {
              nativeEvent: {url?: string};
              preventDefault?: () => void;
            }) => {
              // 仅主文档网络失败才进入错误页；子资源失败（或 url 不可判定）忽略
              const failedUrl = event.nativeEvent?.url;
              if (failedUrl && failedUrl === currentUrlRef.current) {
                // 标记当前加载代际失败：延迟确认运行时据此保留 injectedSessionId（重试仍能注入）。
                // 注意 Android 真实顺序里本事件在第一次 onLoadEnd 之后才到——onLoadEnd 不能
                // 同步判定成功/失败，清理决策一律交给 scheduleTargetConfirm。
                failedGenRef.current = loadGenRef.current;
                setLoadError('页面加载失败：请检查网络连接');
                setWebviewReady(false);
                // WebView 即将卸载（错误页）：清理在途返回请求，防止超时回退
                // 在错误页上凭空触发；同时重置 canGoBack——重试后重新挂载的
                // WebView 历史为空，首个 onNavigationStateChange 到来前不得
                // 按旧值误调 goBack()（应弹退出确认给用户出路）。
                clearPendingBackRequest();
                canGoBackRef.current = false;
              } else {
                // 子资源错误：不隐藏 WebView、不显示错误页，并抑制 WebView 内置错误遮罩
                event.preventDefault?.();
              }
            }}
            onHttpError={(event: {nativeEvent: {statusCode: number}}) => {
              // 服务端 3xx/4xx/5xx（如 401 登录页）必须原样呈现：
              // 只做非阻断轻量提示，绝不隐藏 WebView / 卸载 / 拦截交互。
              setHttpNotice(
                `服务端返回 HTTP ${event.nativeEvent.statusCode}（页面按原样显示）`,
              );
            }}
            onRenderProcessGone={() => {
              setCrashed(true);
              setWebviewReady(false);
              // 同 onError 主文档失败路径：WebView 即将卸载（崩溃页），清理在途
              // 返回请求并重置 canGoBack（恢复后重新挂载的 WebView 历史为空）
              clearPendingBackRequest();
              canGoBackRef.current = false;
            }}
            onLoadEnd={() => {
              setCrashed(false);
              setWebviewReady(true);
              // 兜底再执行一次主题桥脚本（脚本自身幂等，不会重复上报）
              webViewRef.current?.injectJavaScript(themeScript + ';true;');
              // 会话目标兜底：会话行存在但未选中时点击（脚本内有界重试）；
              // 是否清理目标交给延迟确认：Android 失败路径 finish 先于 error，本事件时刻
              // 无法判定成败——确认运行且本代际无失败才清理（后续手动重载不再被旧会话
              // 覆盖）；失败则保留，重试/重新加载仍能注入 target + select 脚本。
              // 注意 error 路径本事件会触发两次（onLoadingFinish + onLoadingError 各一次），
              // 重复排程经 clearTargetConfirmTimer 去重，代际守卫保证幂等。
              const pendingSession = injectedSessionId;
              if (pendingSession && isValidSessionId(pendingSession)) {
                webViewRef.current?.injectJavaScript(
                  buildSessionSelectScript(pendingSession) + ';true;',
                );
                scheduleTargetConfirm();
              }
            }}
          />
          {!webviewReady ? (
            <View
              testID="webview-placeholder"
              nativeID="webview-placeholder"
              style={[styles.webviewPlaceholder, {backgroundColor: theme.bg}]}
              pointerEvents="none">
              <ActivityIndicator color={theme.sub} />
            </View>
          ) : null}
        </View>
      ) : (
        <View
          style={[
            styles.errorContainer,
            {backgroundColor: theme.card, borderColor: theme.border},
          ]}>
          <Text style={{color: theme.text, fontSize: 18, fontWeight: '700'}}>
            {crashed ? '页面崩溃' : url ? '页面无法加载' : '等待隧道分配端口…'}
          </Text>
          <Text
            style={{
              color: theme.sub,
              fontSize: 13,
              marginTop: 10,
              textAlign: 'center',
            }}>
            {crashed
              ? '渲染进程已停止，点击恢复。'
              : url
              ? loadError ?? ''
              : ''}
          </Text>
          {url ? (
            <Pressable
              testID="retry-button"
              nativeID="retry-button"
              accessibilityRole="button"
              accessibilityLabel="重试"
              onPress={() => {
                setLoadError(null);
                setCrashed(false);
                setInterceptMessage(null);
                webViewRef.current?.reload();
              }}
              style={[styles.retryButton, {backgroundColor: theme.accent}]}>
              <Text style={{color: '#fff', fontSize: 15, fontWeight: '700'}}>
                {crashed ? '恢复页面' : '重试'}
              </Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {/* 退出确认：自定义弹窗（替换旧 Alert.alert；样式对齐 App.tsx 既有 Modal 弹窗） */}
      <Modal
        visible={exitDialogVisible}
        transparent
        animationType="fade"
        onRequestClose={closeExitDialog}>
        <Pressable
          testID="exit-dialog-backdrop"
          nativeID="exit-dialog-backdrop"
          accessibilityRole="button"
          accessibilityLabel="点击遮罩取消"
          onPress={closeExitDialog}
          style={styles.dialogOverlay}>
          {/* 卡片自身消费点击（空 onPress），防止卡片内触摸冒泡到遮罩取消逻辑 */}
          <Pressable
            testID="exit-dialog"
            nativeID="exit-dialog"
            accessibilityRole="alert"
            accessibilityLabel="返回连接页确认"
            onPress={() => {}}
            style={[styles.dialogCard, {backgroundColor: theme.card, borderColor: theme.border}]}>
            <Text style={{color: theme.text, fontSize: 18, fontWeight: '700'}}>
              返回连接页？
            </Text>
            <Text style={{color: theme.sub, fontSize: 13, marginTop: 10}}>
              返回后将离开当前浏览页。可点击「继续浏览」留在本页。
            </Text>
            <View style={styles.dialogActions}>
              <Pressable
                testID="exit-cancel"
                nativeID="exit-cancel"
                accessibilityRole="button"
                accessibilityLabel="继续浏览"
                onPress={closeExitDialog}
                style={[
                  styles.dialogButton,
                  {
                    backgroundColor: theme.card,
                    borderWidth: 1,
                    borderColor: theme.border,
                  },
                ]}>
                <Text style={{color: theme.sub, fontSize: 14, fontWeight: '700'}}>
                  继续浏览
                </Text>
              </Pressable>
              <Pressable
                testID="exit-confirm"
                nativeID="exit-confirm"
                accessibilityRole="button"
                accessibilityLabel="返回连接页"
                onPress={() => {
                  closeExitDialog();
                  onBack();
                }}
                style={[styles.dialogButton, {backgroundColor: theme.accent}]}>
                <Text style={{color: '#fff', fontSize: 14, fontWeight: '700'}}>
                  返回连接页
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {flex: 1},
  webviewWrap: {flex: 1},
  webviewPlaceholder: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
  },
  statusBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  statusButtons: {flexDirection: 'row', gap: 8},
  statusButton: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  promptCard: {
    margin: 10,
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    gap: 8,
    alignSelf: 'stretch',
  },
  reconnectButton: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  interceptBar: {
    marginHorizontal: 10,
    marginTop: 6,
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
  errorContainer: {
    flex: 1,
    margin: 10,
    borderWidth: 1,
    borderRadius: 10,
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButton: {
    marginTop: 18,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 10,
  },
  dialogOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 24,
  },
  dialogCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 18,
    maxHeight: '85%',
  },
  dialogActions: {marginTop: 16, gap: 10},
  dialogButton: {
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
});
