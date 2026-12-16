/**
 * useDshNotifications：DSH 事件通知读取的 React 状态层。
 *
 * 行为契约：
 * - 原生模块缺失（hasNotificationModule()=false）→ available=false、
 *   listenerGranted=null、notifications=[]，不抛错、不启动轮询，
 *   对 App 既有功能零影响。
 * - 可用时：挂载后并发加载存储通知 + 通知使用权状态；订阅 DSHNotificationPosted
 *   实时事件（新事件 merge 进列表并设置 latest——仅实时事件触发横幅，
 *   启动加载的历史不触发）。
 * - 前台复查：AppState active 期间每 5000ms 复查一次 isListenerGranted
 *   （ColorOS 可能回收通知使用权）；变为 active 时立即复查 + 拉取一次存储
 *   通知补后台期间事件；非 active 清 interval；卸载全部清理。
 * - 所有异步结果用 mounted/epoch 守卫丢弃过期结果；失败不崩、不假装成功。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { DshNotificationRecord, mergeNotifications } from '../lib/notifications';
import {
  DSHNotificationsMissingError,
  clearStoredNotifications,
  getStoredNotifications,
  hasNotificationModule,
  isNotificationListenerGranted,
  onNotificationPosted,
  openNotificationListenerSettings,
} from '../native/notifications';

/** 前台复查通知使用权的间隔（ColorOS 省电/自启动策略可能回收权限）。 */
const PERMISSION_POLL_INTERVAL_MS = 5000;
/** 列表容量上限（与 mergeNotifications 默认一致）。 */
const MAX_NOTIFICATIONS = 50;

export interface UseDshNotificationsResult {
  /** 原生通知模块是否可用（挂载时检测；运行期发现缺失会翻为 false）。 */
  available: boolean;
  /** 通知使用权状态；null = 未知/不可用。 */
  listenerGranted: boolean | null;
  /** 已归一化的通知列表（新在前，最多 MAX_NOTIFICATIONS 条）。 */
  notifications: DshNotificationRecord[];
  /** 仅实时收到的最新通知（启动加载的历史不触发横幅）。 */
  latest: DshNotificationRecord | null;
  /** 可恢复错误信息（打开设置/清空/刷新失败），成功时清除。 */
  error: string | null;
  clearNotifications: () => Promise<void>;
  openListenerSettings: () => Promise<void>;
  refresh: () => Promise<void>;
  markLatestSeen: () => void;
}

function toErrorMessage(e: unknown, fallback: string): string {
  const msg = e instanceof Error ? e.message : String(e);
  return msg || fallback;
}

export function useDshNotifications(): UseDshNotificationsResult {
  const [available, setAvailable] = useState<boolean>(() => hasNotificationModule());
  const [listenerGranted, setListenerGranted] = useState<boolean | null>(null);
  const [notifications, setNotifications] = useState<DshNotificationRecord[]>([]);
  const [latest, setLatest] = useState<DshNotificationRecord | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  // 代际：卸载时 ++ 使所有在途异步结果失效（与 mountedRef 双重守卫）。
  const epochRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const subscriptionRef = useRef<{ remove(): void } | null>(null);

  const isCurrent = useCallback(
    (epoch: number) => mountedRef.current && epoch === epochRef.current,
    [],
  );

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current != null) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  /** 原生调用失败的统一处理：模块缺失 → available=false；其他 → 记录 error。 */
  const handleNativeFailure = useCallback(
    (e: unknown, fallback: string) => {
      if (e instanceof DSHNotificationsMissingError) {
        setAvailable(false);
      } else {
        setError(toErrorMessage(e, fallback));
      }
    },
    [],
  );

  /** 复查通知使用权（初始加载 / 前台定时复查共用）。 */
  const checkPermission = useCallback(
    async (epoch: number) => {
      try {
        const granted = await isNotificationListenerGranted();
        if (!isCurrent(epoch)) return;
        setListenerGranted(granted === true);
      } catch (e) {
        if (!isCurrent(epoch)) return;
        handleNativeFailure(e, '检查通知使用权失败');
      }
    },
    [isCurrent, handleNativeFailure],
  );

  /** 并发加载存储通知 + 权限状态（初始加载 / active 前台补拉 / 手动 refresh 共用）。 */
  const loadStoredAndPermission = useCallback(
    async (epoch: number) => {
      try {
        const [stored, granted] = await Promise.all([
          getStoredNotifications(),
          isNotificationListenerGranted(),
        ]);
        if (!isCurrent(epoch)) return;
        setNotifications((prev) => mergeNotifications(prev, stored, MAX_NOTIFICATIONS));
        setListenerGranted(granted === true);
        setError(null); // 成功时清除可恢复错误
      } catch (e) {
        if (!isCurrent(epoch)) return;
        handleNativeFailure(e, '加载通知失败');
      }
    },
    [isCurrent, handleNativeFailure],
  );

  // ── 挂载：初始加载 + 实时事件订阅 ──
  useEffect(() => {
    mountedRef.current = true;
    if (hasNotificationModule()) {
      setAvailable(true);
      void loadStoredAndPermission(epochRef.current);
      try {
        subscriptionRef.current = onNotificationPosted((record) => {
          if (!mountedRef.current) return;
          setNotifications((prev) => mergeNotifications(prev, [record], MAX_NOTIFICATIONS));
          setLatest(record); // 仅实时事件触发横幅
        });
      } catch (e) {
        // 订阅失败（竞态下模块被移除等）：不得让未捕获异常波及 App。
        handleNativeFailure(e, '订阅通知事件失败');
      }
    }
    return () => {
      mountedRef.current = false;
      epochRef.current += 1; // 使在途异步结果失效
      if (subscriptionRef.current) {
        subscriptionRef.current.remove();
        subscriptionRef.current = null;
      }
      clearPollTimer();
    };
  }, [loadStoredAndPermission, clearPollTimer, handleNativeFailure]);

  // ── AppState 前台复查（独立 addEventListener，不替换 App 既有的监听） ──
  useEffect(() => {
    if (!available) return undefined;
    let disposed = false;

    const startPolling = () => {
      if (pollTimerRef.current != null) return;
      const epoch = epochRef.current;
      pollTimerRef.current = setInterval(() => {
        void checkPermission(epoch);
      }, PERMISSION_POLL_INTERVAL_MS);
    };

    const handleChange = (next: string) => {
      if (disposed || !mountedRef.current) return;
      if (next !== 'active') {
        // 非前台：停止复查（后台 JS 定时器本就被挂起，这里显式清理）。
        clearPollTimer();
        return;
      }
      // 回到前台：立即复查权限 + 拉取一次存储通知（补后台期间事件）。
      void loadStoredAndPermission(epochRef.current);
      startPolling();
    };

    const subscription = AppState.addEventListener('change', handleChange);
    // 挂载时已在前台（正常启动场景）：立即开始周期复查。
    if (AppState.currentState === 'active') {
      startPolling();
    }
    return () => {
      disposed = true;
      subscription.remove();
      clearPollTimer();
    };
  }, [available, loadStoredAndPermission, checkPermission, clearPollTimer]);

  // ── 用户操作 ──
  const clearNotifications = useCallback(async () => {
    const epoch = epochRef.current;
    try {
      await clearStoredNotifications();
      if (!isCurrent(epoch)) return;
      setNotifications([]);
      setLatest(null);
      setError(null);
    } catch (e) {
      if (!isCurrent(epoch)) return;
      // 失败：保留原列表并记录错误，绝不假装成功。
      handleNativeFailure(e, '清空通知失败');
    }
  }, [isCurrent, handleNativeFailure]);

  const openListenerSettings = useCallback(async () => {
    const epoch = epochRef.current;
    try {
      await openNotificationListenerSettings();
      if (!isCurrent(epoch)) return;
      setError(null); // 成功时清除可恢复错误
    } catch (e) {
      if (!isCurrent(epoch)) return;
      handleNativeFailure(e, '打开通知使用权设置失败');
    }
  }, [isCurrent, handleNativeFailure]);

  const refresh = useCallback(async () => {
    const epoch = epochRef.current;
    await loadStoredAndPermission(epoch);
  }, [loadStoredAndPermission]);

  const markLatestSeen = useCallback(() => {
    setLatest(null);
  }, []);

  return {
    available,
    listenerGranted,
    notifications,
    latest,
    error,
    clearNotifications,
    openListenerSettings,
    refresh,
    markLatestSeen,
  };
}