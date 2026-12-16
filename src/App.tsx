import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Linking,
  Modal,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from 'react-native';
import { PortalState, DEFAULT_STATE, validatePortalState } from './state/types';
import { resolveSchemeForMode } from './lib/theme';
import { Secrets, EMPTY_SECRETS, loadSecrets } from './state/secrets';
import { loadPortalState, savePortalState } from './state/storage';
import { connect, ConnectResult } from './lib/connect';
import { MAX_AUTO_ATTEMPTS, formatRetryNotice, isRetryableErrorCode, nextDelayMs } from './lib/reconnect';
import { getTunnelStatus, onTunnelStatusChanged, stopTunnel, TunnelStatus } from './native/tunnel';
import { buildDirectUrl, buildTunnelUrl } from './lib/url';
import { requestNotificationPermission } from './lib/notificationPermission';
import { useDshNotifications } from './hooks/useDshNotifications';
import { DshNotificationRecord } from './lib/notifications';
import { isValidSessionId, parseSessionDeepLink } from './lib/sessionDeepLink';
import ListenerPermissionBanner from './components/ListenerPermissionBanner';
import NotificationBanner from './components/NotificationBanner';
import ConnectionScreen from './screens/ConnectionScreen';
import BrowseScreen from './screens/BrowseScreen';

/** 深链重复送达去重窗口（ms）：同一原始 URL 在窗口内只处理首次送达。 */
const DEEPLINK_DEDUPE_WINDOW_MS = 1000;

export default function App() {
  // ── 状态 ──
  const [booting, setBooting] = useState(true);
  const [draft, setDraft] = useState<PortalState>(DEFAULT_STATE);

  const osScheme = useColorScheme();
  const isDark = resolveSchemeForMode(draft.themeMode, osScheme) === 'dark';
  const theme = {
    bg: isDark ? '#0b0f14' : '#f2f5f9',
    card: isDark ? '#151c24' : '#ffffff',
    border: isDark ? '#2a3542' : '#d7dee6',
    text: isDark ? '#e8edf3' : '#1a2330',
    sub: isDark ? '#9aa7b5' : '#5c6b7d',
    accent: isDark ? '#4da6ff' : '#0b6bcb',
    danger: isDark ? '#ff6464' : '#d92d20',
    warn: isDark ? '#fbbf24' : '#b45309',
  };
  const [secrets, setSecrets] = useState<Secrets>({ ...EMPTY_SECRETS });
  const [screen, setScreen] = useState<'connect' | 'browse'>('connect');
  const [result, setResult] = useState<
    | { mode: 'direct'; warnings: string[] }
    | { mode: 'tunnel'; status: TunnelStatus; tofuTrusted: boolean; warnings: string[] }
    | null
  >(null);
  const [status, setStatus] = useState<TunnelStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [persistError, setPersistError] = useState<string | null>(null);
  const [foregroundPrompt, setForegroundPrompt] = useState(false);
  const [reconnectPending, setReconnectPending] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [nativeMissing, setNativeMissing] = useState(false);

  // ── 会话目标（点击通知「打开对话」/ 深链 dshportal://session/<id> → 打开对应 DSH 会话） ──
  // requestId 单调递增：BrowseScreen 按 requestId 去重消费；App 清除目标时按
  // requestId 匹配，避免 stale 回调清掉刚设置的新目标。通知点击只设置目标，
  // 绝不自动强制连接（连接页显示 pending 提示，进入浏览页后由 BrowseScreen 消费）。
  const [sessionTarget, setSessionTarget] = useState<{ sessionId: string; requestId: number } | null>(null);
  const sessionRequestCounterRef = useRef(0);
  const openSessionById = useCallback((sessionId: string) => {
    if (!isValidSessionId(sessionId)) return; // 非法 id：no-op（不崩、不设目标）
    sessionRequestCounterRef.current += 1;
    setSessionTarget({ sessionId, requestId: sessionRequestCounterRef.current });
  }, []);
  const handleSessionTargetApplied = useCallback((requestId: number) => {
    // 仅当仍是同一 requestId 才清除（防止 stale 回调清掉更新的目标）
    setSessionTarget((prev) => (prev != null && prev.requestId === requestId ? null : prev));
  }, []);

  // ── DSH 事件通知（通知使用权只读消费；模块缺失时全链路静默降级，
  //    对既有连接/隧道/自动重连逻辑零影响） ──
  const dshNotifications = useDshNotifications();

  // 通知记录 → 会话目标：structured.session 合法才设置目标；无 session/非法一律 no-op。
  const handleOpenNotification = useCallback(
    (record: DshNotificationRecord | null | undefined) => {
      const session = record?.structured?.session;
      if (typeof session === 'string' && isValidSessionId(session)) {
        openSessionById(session);
      }
    },
    [openSessionById],
  );

  // 首次 TOFU / 指纹不匹配 弹窗
  const [tofuDialog, setTofuDialog] = useState<{ fingerprint: string } | null>(null);
  const [mismatchDialog, setMismatchDialog] = useState<{ expected: string; actual: string } | null>(null);
  const pendingResolveRef = useRef<((value: boolean) => void) | null>(null);
  // M2：挂起确认的归属代际——谁创建了这条确认 Promise（手动操作的代际）。
  // 共享确认（用户主动连接/自动重连）ownerEpoch 为 null；过期的手动 finally 只清理
  // 归属自己的确认，绝不关闭新操作/自动重连弹窗。
  const pendingOwnerEpochRef = useRef<number | null>(null);
  const resolvePending = (value: boolean) => {
    const p = pendingResolveRef.current;
    pendingResolveRef.current = null;
    pendingOwnerEpochRef.current = null;
    setTofuDialog(null);
    setMismatchDialog(null);
    p?.(value);
  };
  // 创建确认回调：ownerEpoch === null 表示非手动操作（用户主动连接/自动重连），
  // 其生命周期由 cancelAutoReconnect(autoInFlight) 与 resolvePending 管理。
  const makeConfirmations = useCallback(
    (ownerEpoch: number | null) => ({
      confirmTofu: (fingerprint: string) =>
        new Promise<boolean>((resolve) => {
          pendingResolveRef.current = resolve;
          pendingOwnerEpochRef.current = ownerEpoch;
          setTofuDialog({ fingerprint });
        }),
      confirmMismatch: ({ expectedFingerprint, actualFingerprint }: { expectedFingerprint: string; actualFingerprint: string }) =>
        new Promise<boolean>((resolve) => {
          pendingResolveRef.current = resolve;
          pendingOwnerEpochRef.current = ownerEpoch;
          setMismatchDialog({ expected: expectedFingerprint, actual: actualFingerprint });
        }),
    }),
    [],
  );
  const confirmationsRef = useRef(makeConfirmations(null));

  // 记录当前 browse 状态，供 AppState 回调读取
  const stateRef = useRef({ screen, result, status });
  stateRef.current = { screen, result, status };

  // ── 自动重连状态机 ──
  // draft/secrets/confirmations refs：connect 始终用最新的，避免闭包过期
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const secretsRef = useRef(secrets);
  secretsRef.current = secrets;

  const [autoRetry, setAutoRetry] = useState<{ attempt: number; delayMs: number } | null>(null);
  // 用户主动连接（handleReconnect / handleConnected / handleDisconnect）期间的操作标记：
  // 防止 onTunnelStatusChanged 误把用户的手动失败当作可重连事件。
  const manualOperationRef = useRef(false);
  // 已排程/进行中自动重连的 epoch：cancel 时 ++ 使旧 timer 回调/闭包失效
  const autoRetryEpochRef = useRef(0);
  const autoRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRetryInFlightEpochRef = useRef<number | null>(null);

  // ── 静默重连：本地端口固定 ──
  // 配置 tunnel.localPort===0（自动分配）时，原生侧每次连接都分配新的临时端口，
  // 重连后 localPort 变化 → URL 变化 → WebView 整页刷新。首次隧道连接成功后记录
  // 实际分配的端口，后续自动重连/browse 内手动重连复用同一端口，URL 不变即不重载。
  // 仅配置 localPort===0 时生效；绝不修改 draft、绝不写回持久化配置。
  const pinnedLocalPortRef = useRef<number | null>(null);
  // 构造重连用 connect state：配置 localPort===0 且存在 pin 时返回带固定端口的副本。
  const buildReconnectConnectState = useCallback((): PortalState => {
    const draftNow = draftRef.current;
    const pinned = pinnedLocalPortRef.current;
    if (draftNow.tunnel.localPort === 0 && pinned != null && pinned > 0) {
      return { ...draftNow, tunnel: { ...draftNow.tunnel, localPort: pinned } };
    }
    return draftNow;
  }, []);
  // 隧道连接成功后记录实际分配端口（仅配置为自动分配时生效；配置 localPort>0 时固定用配置值）。
  const pinLocalPortIfAuto = useCallback((localPort: number | null | undefined) => {
    if (localPort == null || localPort <= 0) {
      return;
    }
    if (draftRef.current.tunnel.localPort !== 0) {
      return;
    }
    pinnedLocalPortRef.current = localPort;
  }, []);
  // 离开 browse（断开/返回/设置）或自动重连被取消时清除 pin，下次连接重新由系统分配端口。
  const clearPinnedLocalPort = useCallback(() => {
    pinnedLocalPortRef.current = null;
  }, []);
  // C1：native start() 失败后，DSHTunnelCore.start() 会异步投递 DSHTunnelStatusChanged(ERROR)
  // 到下一帧——记录失败时刻加 3s 的抑制窗口，onTunnelStatusChanged 不得按该自身事件排新一轮重连。
  const suppressAutoRetryUntilRef = useRef(0);
  // C1：自动重连终止（不可重试码或达到上限）后置真，直到用户手动操作/隧道真正 connected 前不再自动重连
  const autoRetryExhaustedRef = useRef(false);
  // H1：AppState 回调中 await getTunnelStatus() 返回后的代际比较
  const appStateEpochRef = useRef(0);
  // M1：handleReconnect 取消守卫——开始时递增并捕获，await 返回后代际变化则丢弃结果
  const manualOpEpochRef = useRef(0);

  // 取消自动重连循环：清 timer、使旧 epoch 回调失效、重置尝试计数、清 UI 状态。
  // 注意：进程中途用户断开/卸载时，飞行中 attempt 仍会通过 epoch 检查拒绝安装 UI（不改它）。
  const cancelAutoReconnect = useCallback(() => {
    // M1：先于 epoch 递增捕获「自动重连在途」标志（epoch 递增后比较永远失效）
    const autoInFlight =
      autoRetryInFlightEpochRef.current != null &&
      autoRetryInFlightEpochRef.current === autoRetryEpochRef.current;
    autoRetryEpochRef.current += 1;
    // M1-NEW：不再无条件递增 manualOpEpochRef——后台/下拉通知栏触发 cancelAutoReconnect
    // 不应作废手动重连的在途 TOFU 确认；真正的用户取消路径（断开/返回/设置页）显式递增。
    // C1：取消（断开/返回/设置页/新循环开始）视为用户操作——重置耗尽标志
    autoRetryExhaustedRef.current = false;
    if (autoRetryTimerRef.current != null) {
      clearTimeout(autoRetryTimerRef.current);
      autoRetryTimerRef.current = null;
    }
    setAutoRetry(null);
    // M1：自动重连在途时，挂起的 TOFU/不匹配确认只能 resolve(false) 并关闭弹窗（不影响用户手动连接的确认框）
    if (autoInFlight) {
      const p = pendingResolveRef.current;
      pendingResolveRef.current = null;
      pendingOwnerEpochRef.current = null;
      setTofuDialog(null);
      setMismatchDialog(null);
      p?.(false);
    }
  }, []);

  const runAutoRetryAttempt = useCallback(
    async (attempt: number, epoch: number) => {
      try {
        // 静默重连：配置 localPort===0 且已有 pin 时复用首次分配的端口（URL 稳定，不整页刷新）
        const r = await connect({ state: buildReconnectConnectState(), secrets: secretsRef.current }, confirmationsRef.current);
        // C1/M1-NEW：判定失败（或非隧道模式结果）并记录抑制窗口——即使 epoch 已过期也必须抑制
        // 原生 start() 异步投递的「自身 ERROR 事件」（此前 epoch 过期提前 return 会跳过抑制）
        if (!(r.ok && r.mode === 'tunnel')) {
          suppressAutoRetryUntilRef.current = Date.now() + 3000;
        }
        // 飞行期间被用户取消/后台/卸载 → 丢弃，绝不安装 UI（safe against resurrection）
        if (epoch !== autoRetryEpochRef.current) {
          // M1：过期的在途尝试若成功建立了隧道，清理孤立隧道
          if (r.ok && r.mode === 'tunnel') {
            void stopTunnel().catch(() => {});
          }
          return;
        }
        if (r.ok && r.mode === 'tunnel') {
          autoRetryExhaustedRef.current = false;
          // H1-NEW：成功路径必须清零抑制窗口——否则成功后紧邻的真实断线会被吞掉
          suppressAutoRetryUntilRef.current = 0;
          setAutoRetry(null);
          setStatus(r.status);
          setResult({
            mode: 'tunnel',
            status: r.status,
            tofuTrusted: false,
            warnings: r.warnings,
          });
          // 静默重连：不再 bump reloadKey——同一页面内实时连接自行恢复；
          // 记录本地端口保持 URL 稳定（仅配置 localPort===0 时生效）。
          pinLocalPortIfAuto(r.status.localPort);
          setForegroundPrompt(false);
          setConnectError(null);
          return;
        }
        // 失败：记录错误（不再安装 browse UI）。直接失败返回值带 code/message。
        // （抑制窗口已在上方 await 返回后设置）
        const message = r.ok ? '直连模式不支持自动重连' : r.message;
        const code = r.ok ? 'INVALID_CONFIG' : r.code;
        const retryable = isRetryableErrorCode(code);
        if (!retryable || attempt >= MAX_AUTO_ATTEMPTS) {
          // 不可重试或已达上限：停手，给出手动重连入口
          autoRetryExhaustedRef.current = true;
          setAutoRetry(null);
          setForegroundPrompt(true);
          setConnectError(`自动重连失败：${message}，请手动重连`);
          // D1：耗尽/不可重试停手前，若失败码为 FORWARD_FAILED（本机端口被占用/转发失败）
          // 同样清除 pin——否则残留死端口会被后续手动重连反复复用。
          // 其余失败码（SSH_UNREACHABLE/INTERNAL 等）保留 pin，维持静默重连语义。
          if (code === 'FORWARD_FAILED') {
            pinnedLocalPortRef.current = null;
          }
          return;
        }
        // 静默重连（D1）：仅当失败码为 FORWARD_FAILED（本机端口被占用/转发失败，原生侧
        // 对 "Address already in use" 等的明确映射）时清除 pin，让下一次尝试重新由系统
        // 分配端口，防止后续重试全部打在死端口上。SSH_UNREACHABLE/INTERNAL 等失败与
        // pin 端口无关（主机不可达/超时）——必须保留 pin，否则短暂断网后第一次重试失败
        // 就会换端口 → URL 变化 → 整页刷新，违背静默重连的核心诉求。
        // 不影响既有错误码判定/抑制窗口逻辑。
        if (code === 'FORWARD_FAILED') {
          pinnedLocalPortRef.current = null;
        }
        // 还有次数：先清掉本尝试的飞行标记（本尝试即将结束，后续排程必须通过 guard），
        // 再按下一次的退避排程。重复排程（error 事件）已在 schedule 端去重。
        if (epoch === autoRetryInFlightEpochRef.current) {
          autoRetryInFlightEpochRef.current = null;
        }
        const nextAttempt = attempt + 1;
        const delayMs = nextDelayMs(nextAttempt);
        scheduleAutoRetry(nextAttempt, delayMs);
      } catch (e) {
        // connect 内部已归一化，理论不会抛；出错时按不可重试处理并停手
        // C1：异常同样抑制来自 start() 自身的延迟 ERROR 事件（即使 epoch 已过期也要抑制）
        suppressAutoRetryUntilRef.current = Date.now() + 3000;
        if (epoch !== autoRetryEpochRef.current) return;
        // D1 一致性：异常路径错误码未知——保守清 pin（理论不可达路径；宁可下次由系统
        // 重新分配端口，也不让未知故障残留死端口被后续重连复用）。
        pinnedLocalPortRef.current = null;
        autoRetryExhaustedRef.current = true;
        setAutoRetry(null);
        setForegroundPrompt(true);
        setConnectError(`自动重连失败：${e instanceof Error ? e.message : String(e)}，请手动重连`);
      } finally {
        if (epoch === autoRetryInFlightEpochRef.current) {
          autoRetryInFlightEpochRef.current = null;
        }
      }
    },
    // scheduleAutoRetry 已在其自身的依赖链上引用，此处沿用空依赖数组以保持稳定
    //（runAutoRetryAttempt 通过闭包引用最新 scheduleAutoRetry/cancelAutoReconnect）。
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const scheduleAutoRetry = useCallback(
    (attempt: number, delayMs: number) => {
      // 重复 error 事件/已排程/已有飞行中尝试 → 不重复排程
      if (autoRetryTimerRef.current != null) return;
      if (
        autoRetryInFlightEpochRef.current != null &&
        autoRetryInFlightEpochRef.current === autoRetryEpochRef.current
      ) {
        return;
      }
      // 飞行中尝试已过期（epoch 已被 cancel/新 cycle 替代）→ 标记失效，可重新排程
      autoRetryInFlightEpochRef.current = null;
      const epoch = ++autoRetryEpochRef.current;
      setAutoRetry({ attempt, delayMs });
      autoRetryTimerRef.current = setTimeout(() => {
        autoRetryTimerRef.current = null;
        if (epoch !== autoRetryEpochRef.current) return; // 旧 epoch 丢弃
        autoRetryInFlightEpochRef.current = epoch;
        void runAutoRetryAttempt(attempt, epoch);
      }, delayMs);
    },
    // 仅依赖自身 refs/callbacks（稳定）
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // 触发 B：回到前台且非 connected → 清掉旧状态并立即排程第 1 次（重新计数）
  const startAutoRetry = useCallback(() => {
    cancelAutoReconnect();
    // cancelAutoReconnect 已 ++epoch 且清 timer；紧随其后排程，epoch 不冲突
    scheduleAutoRetry(1, nextDelayMs(1));
  }, [cancelAutoReconnect, scheduleAutoRetry]);

  // 自动连接守卫：每次 App 挂载最多触发一次，失败/后台/断开均不重复触发
  const autoConnectTriggeredRef = useRef(false);
  const [autoConnectPending, setAutoConnectPending] = useState(false);

  // ── 通知权限：启动后申请一次（仅 Android API 33+；失败静默，不影响任何功能） ──
  useEffect(() => {
    void requestNotificationPermission();
  }, []);

  // ── 会话深链接收（dshportal://session/<sessionId>） ──
  // 冷启动：Linking.getInitialURL() 拿 ACTION_VIEW data URI（RN 0.76 Android）；
  // 已运行：singleTask Activity onNewIntent 经 ReactInstanceManager 发出 'url' 事件。
  // 只解析合法深链并设置会话目标（openSessionById），绝不强制连接/改变既有流程；
  // Linking 缺失/抛错/返回异常值一律静默忽略（测试环境/原生缺失不崩）。
  // 去重：同一原始 URL 可能在极短时间内双送达（冷启动 getInitialURL 与首个 'url' 事件
  // 同值、或事件重复派发）——记录 lastRaw/lastAt，1000ms 窗口内同一 URL 的再次送达忽略，
  // 避免 requestId 双递增触发二次 reload；窗口外用户真正重复点击同一通知仍正常处理，
  // 不同 URL 永不被吞。
  const lastDeepLinkUrlRef = useRef<string | null>(null);
  const lastDeepLinkAtRef = useRef(0);
  useEffect(() => {
    let disposed = false;
    let subscription: { remove(): void } | null = null;
    const handleUrl = (url: unknown) => {
      const raw = typeof url === 'string' ? url : null;
      const now = Date.now();
      if (
        raw != null &&
        lastDeepLinkUrlRef.current === raw &&
        now - lastDeepLinkAtRef.current < DEEPLINK_DEDUPE_WINDOW_MS
      ) {
        return; // 窗口内同一 URL 的重复送达：忽略
      }
      lastDeepLinkUrlRef.current = raw;
      lastDeepLinkAtRef.current = now;
      const sessionId = parseSessionDeepLink(raw);
      if (sessionId) openSessionById(sessionId);
    };
    try {
      // Promise.resolve 包裹：兼容 mock/实现返回非 Promise 的情况；失败忽略。
      void Promise.resolve(Linking.getInitialURL())
        .then((url) => {
          if (!disposed) handleUrl(url);
        })
        .catch(() => {});
    } catch {
      /* Linking 不可用：忽略冷启动深链 */
    }
    try {
      const sub = Linking.addEventListener('url', (event: { url?: string | null }) => {
        if (!disposed) handleUrl(event?.url);
      });
      if (sub && typeof sub.remove === 'function') {
        subscription = sub;
      }
    } catch {
      subscription = null;
    }
    return () => {
      disposed = true;
      try {
        subscription?.remove();
      } catch {
        /* 退订失败忽略 */
      }
    };
  }, [openSessionById]);

  // ── 引导加载 ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { state, error } = await loadPortalState();
        if (cancelled) return;
        setDraft(state);
        if (error) setLoadError(error);
        const { secrets: s, warnings } = await loadSecrets(state.rememberSecrets);
        if (cancelled) return;
        setSecrets(s);
        if (warnings.length > 0) {
          setLoadError((prev) => (prev ? `${prev}；${warnings.join('；')}` : warnings.join('；')));
        }
        if (
          !autoConnectTriggeredRef.current &&
          state.autoConnect === true &&
          state.tunnel.enabled &&
          Object.keys(validatePortalState(state)).length === 0
        ) {
          autoConnectTriggeredRef.current = true;
          setAutoConnectPending(true);
        }
      } catch (e) {
        if (cancelled) return;
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── 状态持久化（防抖） ──
  useEffect(() => {
    if (booting) return;
    const t = setTimeout(() => {
      savePortalState(draft).catch((e) => {
        setPersistError(e instanceof Error ? e.message : String(e));
      });
    }, 400);
    return () => clearTimeout(t);
  }, [draft, booting]);

  // ── 隧道状态事件订阅 ──
  // 收到可重试错误码且当前在 browse 隧道模式且非用户手动操作 → 排程自动重连（见状态机）。
  // 不可重试码 / 非 browse 状态 / 用户手动操作 → 不自动重连；错误照旧展示给用户。
  useEffect(() => {
    try {
      const sub = onTunnelStatusChanged((s: TunnelStatus) => {
        setStatus(s);
        if (s.state === 'connected') {
          // C1：隧道真正 connected 后，耗尽标志复位
          autoRetryExhaustedRef.current = false;
          // H1-NEW：connected 事件同样清零抑制窗口（否则成功后紧邻的断线会被吞掉）
          suppressAutoRetryUntilRef.current = 0;
        }
        if (s.state === 'error' && isRetryableErrorCode(s.errorCode)) {
          // C1：connect() 失败后原生 start() 会异步投递的自身 ERROR 事件——抑制窗口内不得排新一轮
          if (Date.now() < suppressAutoRetryUntilRef.current) return;
          // C1：自动重连已终止（不可重试/达到上限）——直到用户操作或真正 connected 前不得排新一轮
          if (autoRetryExhaustedRef.current) return;
          const { screen: scr, result: res } = stateRef.current;
          if (scr === 'browse' && res?.mode === 'tunnel' && !manualOperationRef.current) {
            // 应用在 inactive/background 时不得排程新的自动重连 timer；status 更新本身不受影响。
            // 兼容：测试环境 AppState.currentState 可能为 null/undefined，仅在明确非 active 时跳过
            if (AppState.currentState != null && AppState.currentState !== 'active') return;
            scheduleAutoRetry(1, nextDelayMs(1));
          }
        }
      });
      return () => sub.remove();
    } catch (e) {
      // 原生模块不可用：直接模式仍可用
      setNativeMissing(true);
      return undefined;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── AppState 生命周期 ──
  // 隧道停止由原生在最后一个 Activity onStop 时执行（JS 定时器在后台被挂起，不可靠）。
  // JS 侧职责：仅在回到前台时用 getTunnelStatus() 刷新 UI 状态；停在浏览页且隧道
  // 已断开时显示「隧道已断开，点击重连」提示，并排程自动重连。
  // inactive/background：清掉已排程的自动重连 timer（保证后台不会发起连接），其余不做任何事。
  useEffect(() => {
    let cancelled = false;
    const sub = AppState.addEventListener('change', (next) => {
      // H1：每次 change 递增代际，使在途 getTunnelStatus() 的之后结果失效
      const epoch = ++appStateEpochRef.current;
      if (next !== 'active') {
        // inactive（下拉通知栏/系统弹窗/分屏等仍在前台但失去焦点）与 background
        // （完全进入后台）都不触发 JS 侧 stop——原生生命周期负责停隧道，
        // JS 再停会造成重复/竞态，尤其回前台时可能误停刚恢复的隧道。
        // 唯一 JS 侧职责：清掉已排程的自动重连 timer。
        cancelAutoReconnect();
        return;
      }
      const { screen: scr, result: res } = stateRef.current;
      if (scr !== 'browse' || res?.mode !== 'tunnel') return;
      void (async () => {
        try {
          const s = await getTunnelStatus();
          if (cancelled) return;
          if (epoch !== appStateEpochRef.current) return;
          // H1：await 期间应用可能再次进入后台（或组件卸载之后），复核前台状态
          if (AppState.currentState !== 'active') return;
          // H1：await 期间可能已断开/返回/进设置，复核浏览页状态
          const { screen: scrNow, result: resNow } = stateRef.current;
          if (scrNow !== 'browse' || resNow?.mode !== 'tunnel') return;
          setStatus(s);
          // H1-v12：手动操作在进行中（含挂起的 TOFU/不匹配确认）——只更新 status，
          // 不启动自动重连，不强行改 foregroundPrompt（避免盖住手动流程提示）。
          // 否则并发 connect() 会覆盖 pendingResolveRef.current，导致 handleReconnect()
          // 永久挂起、manualOperationRef 锁死。
          if (manualOperationRef.current || pendingResolveRef.current != null) {
            return;
          }
          if (s.state === 'connected') {
            setForegroundPrompt(false);
            return;
          }
          setForegroundPrompt(true);
          // 隧道未连接（含原生后台停隧道后的 idle）→ 重置尝试计数并立即排程重连
          startAutoRetry();
        } catch {
          // 原生模块缺失（直连模式 / 测试环境）：静默降级，不崩。
        }
      })();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 卸载时一并取消自动重连（清 timer、使旧 epoch 失效）
  useEffect(() => {
    return () => {
      cancelAutoReconnect();
    };
  }, [cancelAutoReconnect]);

  // ── 连通 ──
  const handleConnected = useCallback((r: Extract<ConnectResult, { ok: true }>) => {
    Keyboard.dismiss();
    // 用户主动连接（ConnectionScreen 在 connect 期间 screen='connect'），
    // 立即取消自动重连循环，避免重叠。
    cancelAutoReconnect();
    // H1-NEW：连接成功后清零抑制窗口
    suppressAutoRetryUntilRef.current = 0;
    if (r.mode === 'direct') {
      setResult({ mode: 'direct', warnings: r.warnings });
      setStatus(null);
    } else {
      setResult({ mode: 'tunnel', status: r.status, tofuTrusted: r.tofuTrusted, warnings: r.warnings });
      setStatus(r.status);
      // 静默重连铺垫：配置 localPort===0 时记录本次实际分配端口，供后续重连复用（URL 稳定）
      pinLocalPortIfAuto(r.status.localPort);
    }
    setConnectError(null);
    setForegroundPrompt(false);
    setScreen('browse');
    setReloadKey((k) => k + 1);
  }, [cancelAutoReconnect, pinLocalPortIfAuto]);

  const handleDisconnect = useCallback(() => {
    Keyboard.dismiss();
    cancelAutoReconnect();
    // 离开 browse（用户断开）：清除固定端口，下次连接重新由系统分配
    clearPinnedLocalPort();
    // M1-NEW：断开是「用户取消」路径——在途手动重连必须判定为过期
    manualOpEpochRef.current += 1;
    // M2：一并复位手动操作状态与挂起的确认弹窗，避免标志/弹窗卡死。
    // 取消路径即用户取消——归属旧操作的挂起确认一并 resolve(false)。
    manualOperationRef.current = false;
    setReconnectPending(false);
    const p = pendingResolveRef.current;
    pendingResolveRef.current = null;
    pendingOwnerEpochRef.current = null;
    setTofuDialog(null);
    setMismatchDialog(null);
    p?.(false);
    if (result?.mode === 'tunnel') {
      void stopTunnel()
        .then((s) => setStatus(s))
        .catch(() => setStatus(null));
    }
    setScreen('connect');
    setForegroundPrompt(false);
  }, [cancelAutoReconnect, clearPinnedLocalPort, result]);

  const handleSettings = useCallback(() => {
    Keyboard.dismiss();
    cancelAutoReconnect();
    // 离开 browse（进入设置页）：清除固定端口，下次连接重新由系统分配
    clearPinnedLocalPort();
    // M1-NEW：设置页路径是「用户取消」路径——在途手动重连必须判定为过期
    manualOpEpochRef.current += 1;
    // M2：一并复位手动操作状态与挂起的确认弹窗，避免标志/弹窗卡死。
    // 取消路径即用户取消——归属旧操作的挂起确认一并 resolve(false)。
    manualOperationRef.current = false;
    setReconnectPending(false);
    const p = pendingResolveRef.current;
    pendingResolveRef.current = null;
    pendingOwnerEpochRef.current = null;
    setTofuDialog(null);
    setMismatchDialog(null);
    p?.(false);
    setScreen('connect');
    setForegroundPrompt(false);
  }, [cancelAutoReconnect, clearPinnedLocalPort]);

  const handleBack = useCallback(() => {
    Keyboard.dismiss();
    cancelAutoReconnect();
    // 离开 browse（返回连接页）：清除固定端口，下次连接重新由系统分配
    clearPinnedLocalPort();
    // M1-NEW：返回路径是「用户取消」路径——在途手动重连必须判定为过期
    manualOpEpochRef.current += 1;
    // M2：一并复位手动操作状态与挂起的确认弹窗，避免标志/弹窗卡死。
    // 取消路径即用户取消——归属旧操作的挂起确认一并 resolve(false)。
    manualOperationRef.current = false;
    setReconnectPending(false);
    const p = pendingResolveRef.current;
    pendingResolveRef.current = null;
    pendingOwnerEpochRef.current = null;
    setTofuDialog(null);
    setMismatchDialog(null);
    p?.(false);
    setScreen('connect');
    setForegroundPrompt(false);
  }, [cancelAutoReconnect, clearPinnedLocalPort]);

  const handleReconnect = useCallback(async () => {
    cancelAutoReconnect(); // 手动重连开工前先取消自动重连，防止重叠
    manualOperationRef.current = true;
    const manualOpEpoch = ++manualOpEpochRef.current;
    setReconnectPending(true);
    setConnectError(null);
    // M2：本次手动操作使用独立的 confirmations 副本，确认带归属代际标签——
    // finally 才能安全区分「本操作确实拥有的挂起确认」与「新操作/共享确认」。
    const manualConfirmations = makeConfirmations(manualOpEpoch);
    try {
      const r = await connect({ state: buildReconnectConnectState(), secrets: secretsRef.current }, manualConfirmations);
      // M1-NEW：失败时先设置抑制窗口——即使过期也必须抑制原生 start() 延迟投递的「自身 ERROR 事件」
      if (!r.ok) {
        suppressAutoRetryUntilRef.current = Date.now() + 3000;
      }
      // M1：在途期间被取消（断开/返回/设置页）或用户离开 browse → 丢弃，绝不安装 UI
      if (manualOpEpoch !== manualOpEpochRef.current || stateRef.current.screen !== 'browse') {
        // 成功建立的隧道若已过期，清理孤立隧道
        if (r.ok && r.mode === 'tunnel') {
          void stopTunnel().catch(() => {});
        }
        return;
      }
      if (r.ok) {
        // HIGH 配套：成功安装结果前，先清可能已排程的自动重连，避免成功后多余 connect
        cancelAutoReconnect();
        autoRetryExhaustedRef.current = false;
        // H1-NEW：成功路径清零抑制窗口（否则成功后紧邻的断线会被吞掉）
        suppressAutoRetryUntilRef.current = 0;
        setResult(
          r.mode === 'direct'
            ? { mode: 'direct', warnings: r.warnings }
            : { mode: 'tunnel', status: r.status, tofuTrusted: r.tofuTrusted, warnings: r.warnings },
        );
        if (r.mode === 'tunnel') {
          setStatus(r.status);
          // 静默重连：不再 bump reloadKey——URL 不变即不重载 WebView；
          // 记录本地端口保持 URL 稳定（仅配置 localPort===0 时生效）。
          pinLocalPortIfAuto(r.status.localPort);
        }
        setForegroundPrompt(false);
      } else {
        // 失败：抑制窗口已在上方设置
        setConnectError(r.message);
        // D1：FORWARD_FAILED（本机端口被占用/转发失败）→ 清除 pin，下一次手动重连由
        // 系统重新分配端口，打破「连续点重连反复打同一死端口」的循环。
        // SSH_UNREACHABLE/INTERNAL 等失败与 pin 端口无关——保留 pin，维持静默重连语义。
        if (r.code === 'FORWARD_FAILED') {
          pinnedLocalPortRef.current = null;
        }
      }
    } catch (e) {
      // C1：异常同样抑制来自 start() 自身的延迟 ERROR 事件
      suppressAutoRetryUntilRef.current = Date.now() + 3000;
      // D1 一致性：异常路径错误码未知——保守清 pin（理论不可达路径；宁可下次由系统
      // 重新分配端口，也不让未知故障残留死端口被后续重连复用）。
      pinnedLocalPortRef.current = null;
      if (manualOpEpoch === manualOpEpochRef.current && stateRef.current.screen === 'browse') {
        setConnectError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      // M2：仅当本操作仍是最新的（代际未变）才复位标志/UI——
      // 过期的 finally 不得误清新操作（新一轮 handleReconnect）的 manualOperationRef/reconnectPending。
      if (manualOpEpoch === manualOpEpochRef.current) {
        manualOperationRef.current = false;
        setReconnectPending(false);
      } else if (pendingOwnerEpochRef.current === manualOpEpoch && pendingResolveRef.current != null) {
        // 过期但本操作确实拥有挂起的确认：resolve(false) 并关闭弹窗（绝不误关新操作/共享确认的弹窗）
        const p = pendingResolveRef.current;
        pendingResolveRef.current = null;
        pendingOwnerEpochRef.current = null;
        setTofuDialog(null);
        setMismatchDialog(null);
        p?.(false);
      }
    }
  }, [cancelAutoReconnect, makeConfirmations, buildReconnectConnectState, pinLocalPortIfAuto]);

  // ── URL 推导 ──
  const effectiveUrl = useMemo(() => {
    if (!result) return null;
    try {
      if (result.mode === 'direct') {
        return buildDirectUrl(draft.direct.host.trim(), draft.direct.port);
      }
      // 隧道模式优先使用当前 status；pin 生效时重连保持同一本地端口（URL 不变，WebView 不重载），
      // 仅当 pin 失效回退为新临时端口时 localPort 才变化。未 connected 时回退到
      // result.status.localPort。
      const port =
        status?.state === 'connected' && status.localPort != null
          ? status.localPort
          : result.status.localPort;
      if (port == null) return null;
      return buildTunnelUrl(port);
    } catch {
      return null;
    }
  }, [result, status, draft.direct.host, draft.direct.port]);

  const handleAutoConnectHandled = useCallback(() => {
    setAutoConnectPending(false);
  }, []);

  const confirmations = confirmationsRef.current;

  // 最新实时通知是否带合法 session（决定横幅是否显示「打开对话」按钮）
  const latestNotification = dshNotifications.latest;
  const latestSessionId = latestNotification?.structured?.session;
  const bannerCanOpenSession =
    typeof latestSessionId === 'string' && isValidSessionId(latestSessionId);

  // ── 渲染 ──
  if (booting) {
    return (
      <View style={[styles.boot, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.accent} />
        <Text style={{ color: theme.sub, marginTop: 12, fontSize: 13 }}>正在加载配置…</Text>
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={theme.bg} />
      {loadError ? (
        <View style={[styles.banner, { backgroundColor: theme.card, borderColor: theme.warn }]}>
          <Text style={{ color: theme.warn, fontSize: 12, flex: 1 }}>
            ⚠ {loadError}
            {nativeMissing ? '（原生模块不可用，仅直接模式可用）' : ''}
          </Text>
        </View>
      ) : null}
      {/* 通知使用权失效横幅（前台复查发现权限被回收时可见，引导重新授权） */}
      <ListenerPermissionBanner
        themeMode={draft.themeMode}
        listenerGranted={dshNotifications.listenerGranted}
        available={dshNotifications.available}
        onOpenListenerSettings={() => void dshNotifications.openListenerSettings()}
      />
      {/* 最新实时通知横幅（仅实时收到的新通知触发；启动加载的历史不触发）。
          latest 带合法 session 时提供「打开对话」入口：设置会话目标并关闭横幅。 */}
      {latestNotification ? (
        <NotificationBanner
          themeMode={draft.themeMode}
          notification={latestNotification}
          onDismiss={dshNotifications.markLatestSeen}
          onOpen={
            bannerCanOpenSession
              ? () => {
                  handleOpenNotification(latestNotification);
                  // 从横幅打开：同时关闭横幅（markLatestSeen）
                  dshNotifications.markLatestSeen();
                }
              : undefined
          }
        />
      ) : null}

      {screen === 'connect' ? (
        <ConnectionScreen
          draft={draft}
          secrets={secrets}
          onChangeDraft={setDraft}
          onChangeSecrets={setSecrets}
          confirmations={confirmations}
          onConnected={handleConnected}
          persistError={persistError}
          autoConnectPending={autoConnectPending}
          onAutoConnectHandled={handleAutoConnectHandled}
          pendingSessionNotice={sessionTarget ? sessionTarget.sessionId : null}
          notificationPanel={{
            available: dshNotifications.available,
            listenerGranted: dshNotifications.listenerGranted,
            notifications: dshNotifications.notifications,
            error: dshNotifications.error,
            onOpenListenerSettings: () => void dshNotifications.openListenerSettings(),
            onClear: () => void dshNotifications.clearNotifications(),
            onOpenNotification: handleOpenNotification,
          }}
        />
      ) : (
        <BrowseScreen
          url={effectiveUrl}
          themeMode={draft.themeMode}
          status={status}
          mode={result?.mode ?? null}
          reloadKey={reloadKey}
          foregroundPromptVisible={foregroundPrompt || autoRetry !== null}
          reconnectPending={reconnectPending || autoRetry !== null}
          connectError={autoRetry !== null ? formatRetryNotice(autoRetry.attempt, autoRetry.delayMs) : connectError}
          onBack={handleBack}
          onSettings={handleSettings}
          onDisconnect={handleDisconnect}
          onReconnect={handleReconnect}
          sessionTarget={result != null ? sessionTarget : null}
          onSessionTargetApplied={handleSessionTargetApplied}
        />
      )}

      {/* 首次 TOFU 指纹确认 */}
      <Modal visible={tofuDialog !== null} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={[styles.modal, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>首次连接 · 主机密钥指纹</Text>
            <Text style={{ color: theme.sub, fontSize: 13, marginTop: 10 }}>
              这是首次连接此 SSH 主机。请确认指纹与服务器核对无误后再信任：
            </Text>
            <Text
              style={{
                color: theme.accent,
                fontSize: 12,
                marginTop: 10,
                fontFamily: 'monospace',
              }}
            >
              {tofuDialog?.fingerprint ?? ''}
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                testID="tofu-confirm"
                nativeID="tofu-confirm"
                accessibilityRole="button"
                accessibilityLabel="确认并信任"
                onPress={() => resolvePending(true)}
                style={[styles.modalButton, { backgroundColor: theme.accent }]}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>确认并信任</Text>
              </Pressable>
              <Pressable
                testID="tofu-cancel"
                nativeID="tofu-cancel"
                accessibilityRole="button"
                accessibilityLabel="取消"
                onPress={() => resolvePending(false)}
                style={[styles.modalButton, { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border }]}
              >
                <Text style={{ color: theme.sub, fontWeight: '700' }}>取消</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* 指纹不匹配：高危警告 */}
      <Modal visible={mismatchDialog !== null} transparent animationType="fade">
        <View style={styles.modalOverlay}>
          <View
            style={[styles.modal, { backgroundColor: theme.card, borderColor: theme.danger, borderWidth: 2 }]}
          >
            <Text style={{ color: theme.danger, fontSize: 18, fontWeight: '800' }}>
              ⚠ 主机密钥已改变
            </Text>
            <Text style={{ color: theme.sub, fontSize: 13, marginTop: 10 }}>
              当前指纹与首次信任的指纹不一致。可能是服务器密钥轮换，也可能存在中间人攻击。
            </Text>
            <View style={{ marginTop: 12, gap: 6 }}>
              <Text style={{ color: theme.sub, fontSize: 11 }}>
                已信任：<Text style={{ color: theme.text, fontFamily: 'monospace' }}>{mismatchDialog?.expected ?? ''}</Text>
              </Text>
              <Text style={{ color: theme.sub, fontSize: 11 }}>
                当前：<Text style={{ color: theme.danger, fontFamily: 'monospace' }}>{mismatchDialog?.actual ?? ''}</Text>
              </Text>
            </View>
            <View style={styles.modalActions}>
              <Pressable
                testID="mismatch-forget"
                nativeID="mismatch-forget"
                accessibilityRole="button"
                accessibilityLabel="忘记并重新信任"
                onPress={() => resolvePending(true)}
                style={[styles.modalButton, { backgroundColor: theme.danger }]}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>忘记并重新信任</Text>
              </Pressable>
              <Pressable
                testID="mismatch-cancel"
                nativeID="mismatch-cancel"
                accessibilityRole="button"
                accessibilityLabel="取消"
                onPress={() => resolvePending(false)}
                style={[styles.modalButton, { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border }]}
              >
                <Text style={{ color: theme.sub, fontWeight: '700' }}>取消</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  banner: { borderBottomWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 24,
  },
  modal: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 18,
    maxHeight: '85%',
  },
  modalActions: { marginTop: 16, gap: 10 },
  modalButton: {
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
});
