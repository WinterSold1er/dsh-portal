/**
 * useDshNotifications hook 测试（mock ../src/native/notifications 包装层，
 * AppState 用 spyOn 拦截并手动触发，方式参考 __tests__/AppState.test.tsx）：
 * - 模块缺失降级（available=false、不轮询、不订阅、不抛错）；
 * - 挂载加载历史 + 权限，latest 保持 null（历史不触发横幅）；
 * - 实时事件进入列表并设置 latest；markLatestSeen 清除；
 * - 清空成功/失败（失败保留原列表）；打开设置失败设 error、成功清除；
 * - 权限 true/false/active 复查回收；前台 5000ms 轮询、后台清 interval；
 * - 卸载取消订阅/清定时器/移除 AppState 监听；卸载后不再复查；
 * - 卸载后 resolve 的在途请求被守卫丢弃（mergeNotifications updater 间谍鉴别）；
 * - refresh 重新拉取；加载失败设 error；模块缺失类错误翻 available=false。
 */
import { jest, describe, it, beforeEach, afterEach, expect } from '@jest/globals';
import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';

jest.mock('../../src/native/notifications', () => {
  class DSHNotificationsMissingError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'DSHNotificationsMissingError';
    }
  }
  return {
    __esModule: true,
    DSHNotificationsMissingError,
    hasNotificationModule: jest.fn(() => true),
    isNotificationListenerGranted: jest.fn(async () => true),
    openNotificationListenerSettings: jest.fn(async () => {}),
    getStoredNotifications: jest.fn(async () => []),
    clearStoredNotifications: jest.fn(async () => {}),
    onNotificationPosted: jest.fn(() => ({ remove: jest.fn() })),
  };
});

// mergeNotifications 包一层间谍（真实实现透传）：用于鉴别「卸载后在途请求
// 是否真的没有触发 setNotifications」——见卸载清理 describe 中的说明。
// 注意：factory 内不得出现具名类型/变量引用（babel-plugin-jest-hoist 限制），
// 类型用内联字面量。
jest.mock('../../src/lib/notifications', () => {
  const actual = jest.requireActual('../../src/lib/notifications') as {
    mergeNotifications: (...args: any[]) => any;
  };
  return {
    ...actual,
    mergeNotifications: jest.fn(actual.mergeNotifications),
  };
});

import * as notificationsNative from '../../src/native/notifications';
import { DSHNotificationsMissingError } from '../../src/native/notifications';
import {
  useDshNotifications,
  UseDshNotificationsResult,
} from '../../src/hooks/useDshNotifications';
import * as notificationsLib from '../../src/lib/notifications';
import { DshNotificationRecord } from '../../src/lib/notifications';

const mocked = notificationsNative as jest.Mocked<typeof notificationsNative>;

function rec(id: string, postTime: number, overrides: Partial<DshNotificationRecord> = {}): DshNotificationRecord {
  return {
    id,
    key: `key-${id}`,
    packageName: 'com.wintersold1er.dshportal',
    channelId: 'dsh_events',
    notificationId: 1,
    postTime,
    receivedAt: postTime,
    title: `标题 ${id}`,
    text: `正文 ${id}`,
    bigText: null,
    structured: { v: 1, event: 'turn-complete', session: `session-${id}` },
    degradedReason: null,
    ...overrides,
  };
}

// ── 探针组件：渲染即捕获最新 hook 返回值 ──
let result: UseDshNotificationsResult | null = null;
function Probe() {
  result = useDshNotifications();
  return null;
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

let postedListener: ((record: DshNotificationRecord) => void) | null = null;
let subscriptionRemove: jest.Mock;

function renderHook() {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<Probe />);
  });
  return tree;
}

const mount = async () => {
  const tree = renderHook();
  await act(async () => {
    await flushMicrotasks();
  });
  return tree;
};

let appStateHandlers: Array<(next: string) => void> = [];
let addEventListenerSpy: { mockRestore(): void } | null = null;
let prevCurrentState: unknown;

const emitAppState = (next: 'active' | 'inactive' | 'background') => {
  act(() => {
    for (const h of [...appStateHandlers]) h(next);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  result = null;
  postedListener = null;
  subscriptionRemove = jest.fn();
  mocked.hasNotificationModule.mockReturnValue(true);
  mocked.isNotificationListenerGranted.mockResolvedValue(true);
  mocked.openNotificationListenerSettings.mockResolvedValue(undefined);
  mocked.getStoredNotifications.mockResolvedValue([]);
  mocked.clearStoredNotifications.mockResolvedValue(undefined);
  mocked.onNotificationPosted.mockImplementation((listener) => {
    postedListener = listener;
    return { remove: subscriptionRemove };
  });

  appStateHandlers = [];
  jest.useFakeTimers();
  prevCurrentState = (AppState as any).currentState;
  (AppState as any).currentState = 'active';
  addEventListenerSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation(
    (...args: unknown[]) => {
      const handler = args[args.length - 1] as (next: string) => void;
      appStateHandlers.push(handler);
      return {
        remove: () => {
          appStateHandlers = appStateHandlers.filter((h) => h !== handler);
        },
      } as never;
    },
  );
});

afterEach(() => {
  jest.useRealTimers();
  addEventListenerSpy?.mockRestore();
  appStateHandlers = [];
  (AppState as any).currentState = prevCurrentState;
});

describe('模块缺失降级', () => {
  it('hasNotificationModule=false：available=false、不加载、不订阅、不注册 AppState、不轮询', async () => {
    mocked.hasNotificationModule.mockReturnValue(false);
    const tree = await mount();
    expect(result!.available).toBe(false);
    expect(result!.listenerGranted).toBeNull();
    expect(result!.notifications).toEqual([]);
    expect(result!.latest).toBeNull();
    expect(result!.error).toBeNull();
    expect(mocked.getStoredNotifications).not.toHaveBeenCalled();
    expect(mocked.isNotificationListenerGranted).not.toHaveBeenCalled();
    expect(mocked.onNotificationPosted).not.toHaveBeenCalled();
    expect(appStateHandlers.length).toBe(0);
    // 推进时间也不得发起任何复查
    await act(async () => {
      jest.advanceTimersByTime(20000);
      await flushMicrotasks();
    });
    expect(mocked.isNotificationListenerGranted).not.toHaveBeenCalled();
    tree.unmount();
  });
});

describe('挂载加载', () => {
  it('并发加载存储通知与权限状态；历史通知不触发 latest 横幅', async () => {
    mocked.getStoredNotifications.mockResolvedValue([rec('a', 100), rec('b', 200)]);
    mocked.isNotificationListenerGranted.mockResolvedValue(true);
    const tree = await mount();
    expect(result!.available).toBe(true);
    expect(result!.listenerGranted).toBe(true);
    expect(result!.notifications).toHaveLength(2);
    expect(result!.latest).toBeNull();
    expect(mocked.getStoredNotifications).toHaveBeenCalledTimes(1);
    expect(mocked.isNotificationListenerGranted).toHaveBeenCalledTimes(1);
    expect(mocked.onNotificationPosted).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('加载失败：设置 error（不吞错）且 available 保持', async () => {
    mocked.getStoredNotifications.mockRejectedValue(new Error('加载失败'));
    const tree = await mount();
    expect(result!.error).toBe('加载失败');
    expect(result!.available).toBe(true);
    expect(result!.notifications).toEqual([]);
    tree.unmount();
  });

  it('原生调用报告模块缺失（DSHNotificationsMissingError）→ available=false', async () => {
    mocked.getStoredNotifications.mockRejectedValue(
      new DSHNotificationsMissingError('模块已消失'),
    );
    const tree = await mount();
    expect(result!.available).toBe(false);
    expect(result!.error).toBeNull();
    tree.unmount();
  });

  it('订阅抛模块缺失错误 → available=false（不让未捕获异常波及 App）', async () => {
    mocked.onNotificationPosted.mockImplementation(() => {
      throw new DSHNotificationsMissingError('模块已消失');
    });
    const tree = await mount();
    expect(result!.available).toBe(false);
    tree.unmount();
  });
});

describe('实时事件', () => {
  it('DSHNotificationPosted 事件 merge 进列表并设置 latest；markLatestSeen 清除', async () => {
    const tree = await mount();
    expect(postedListener).not.toBeNull();
    const live = rec('live-1', 9000, {
      structured: { v: 1, event: 'needs-input', session: 'session-live' },
    });
    act(() => {
      postedListener!(live);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(result!.latest).toEqual(live);
    expect(result!.notifications.some((r) => r.id === 'live-1')).toBe(true);
    // 同 id 重复投递：去重，不重复计数
    act(() => {
      postedListener!(live);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(result!.notifications.filter((r) => r.id === 'live-1')).toHaveLength(1);
    // 用户确认 → latest 清除，列表保留
    act(() => {
      result!.markLatestSeen();
    });
    expect(result!.latest).toBeNull();
    expect(result!.notifications.some((r) => r.id === 'live-1')).toBe(true);
    tree.unmount();
  });
});

describe('用户操作', () => {
  it('clearNotifications 成功：清空列表与 latest', async () => {
    mocked.getStoredNotifications.mockResolvedValue([rec('a', 100)]);
    const tree = await mount();
    act(() => {
      postedListener!(rec('live-1', 9000));
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(result!.latest).not.toBeNull();
    await act(async () => {
      await result!.clearNotifications();
      await flushMicrotasks();
    });
    expect(mocked.clearStoredNotifications).toHaveBeenCalledTimes(1);
    expect(result!.notifications).toEqual([]);
    expect(result!.latest).toBeNull();
    expect(result!.error).toBeNull();
    tree.unmount();
  });

  it('clearNotifications 失败：设置 error 且保留原列表（不假装成功）', async () => {
    mocked.getStoredNotifications.mockResolvedValue([rec('a', 100)]);
    const tree = await mount();
    mocked.clearStoredNotifications.mockRejectedValue(new Error('清空失败'));
    await act(async () => {
      await result!.clearNotifications();
      await flushMicrotasks();
    });
    expect(result!.error).toBe('清空失败');
    expect(result!.notifications).toHaveLength(1);
    tree.unmount();
  });

  it('openListenerSettings：失败设置 error，成功后清除', async () => {
    const tree = await mount();
    mocked.openNotificationListenerSettings.mockRejectedValue(new Error('无法打开设置'));
    await act(async () => {
      await result!.openListenerSettings();
      await flushMicrotasks();
    });
    expect(result!.error).toBe('无法打开设置');
    mocked.openNotificationListenerSettings.mockResolvedValue(undefined);
    await act(async () => {
      await result!.openListenerSettings();
      await flushMicrotasks();
    });
    expect(result!.error).toBeNull();
    expect(mocked.openNotificationListenerSettings).toHaveBeenCalledTimes(2);
    tree.unmount();
  });

  it('refresh：重新拉取存储通知与权限状态', async () => {
    const tree = await mount();
    mocked.getStoredNotifications.mockResolvedValue([rec('refreshed', 500)]);
    mocked.isNotificationListenerGranted.mockResolvedValue(false);
    await act(async () => {
      await result!.refresh();
      await flushMicrotasks();
    });
    expect(mocked.getStoredNotifications.mock.calls.length).toBe(2);
    expect(result!.notifications).toHaveLength(1);
    expect(result!.notifications[0].id).toBe('refreshed');
    expect(result!.listenerGranted).toBe(false);
    tree.unmount();
  });
});

describe('权限复查（AppState）', () => {
  it('active 复查：权限从 true 被回收为 false，并补拉存储通知', async () => {
    mocked.isNotificationListenerGranted.mockResolvedValue(true);
    const tree = await mount();
    expect(result!.listenerGranted).toBe(true);
    expect(appStateHandlers.length).toBe(1); // hook 注册了独立的 AppState 监听

    mocked.isNotificationListenerGranted.mockResolvedValue(false);
    mocked.getStoredNotifications.mockResolvedValue([rec('bg-event', 8888)]);
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(result!.listenerGranted).toBe(false);
    // active 立即补拉一次存储通知（补后台期间事件）
    expect(mocked.getStoredNotifications.mock.calls.length).toBe(2);
    expect(result!.notifications.some((r) => r.id === 'bg-event')).toBe(true);
    tree.unmount();
  });

  it('前台每 5000ms 复查一次权限；后台清 interval；回前台恢复', async () => {
    const tree = await mount();
    // 挂载时 currentState='active'：初始加载已调用 1 次，且轮询已启动
    expect(mocked.isNotificationListenerGranted.mock.calls.length).toBe(1);
    await act(async () => {
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
    });
    expect(mocked.isNotificationListenerGranted.mock.calls.length).toBe(2); // 第一次轮询 tick
    await act(async () => {
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
    });
    expect(mocked.isNotificationListenerGranted.mock.calls.length).toBe(3);

    // 后台：清 interval，不再复查
    emitAppState('background');
    const afterBackground = mocked.isNotificationListenerGranted.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(30000);
      await flushMicrotasks();
    });
    expect(mocked.isNotificationListenerGranted.mock.calls.length).toBe(afterBackground);

    // 回前台：补拉 + 轮询恢复
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });
    const afterActive = mocked.isNotificationListenerGranted.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
    });
    expect(mocked.isNotificationListenerGranted.mock.calls.length).toBeGreaterThan(afterActive);
    tree.unmount();
  });

  it('inactive/background 不触发复查', async () => {
    const tree = await mount();
    emitAppState('inactive');
    await act(async () => {
      jest.advanceTimersByTime(20000);
      await flushMicrotasks();
    });
    emitAppState('background');
    await act(async () => {
      jest.advanceTimersByTime(20000);
      await flushMicrotasks();
    });
    // 仍只有初始加载那 1 次
    expect(mocked.isNotificationListenerGranted.mock.calls.length).toBe(1);
    tree.unmount();
  });
});

describe('卸载清理', () => {
  // 注意：unmount 必须包在 act 内，否则 effect 清理不执行（interval/订阅泄漏）。
  it('取消订阅、清 interval、移除 AppState 监听；卸载后不再复查', async () => {
    const tree = await mount();
    expect(subscriptionRemove).not.toHaveBeenCalled();
    expect(appStateHandlers.length).toBe(1);
    act(() => {
      tree.unmount();
    });
    expect(subscriptionRemove).toHaveBeenCalledTimes(1);
    expect(appStateHandlers.length).toBe(0);
    const callsAfterUnmount = mocked.isNotificationListenerGranted.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(30000);
      await flushMicrotasks();
    });
    expect(mocked.isNotificationListenerGranted.mock.calls.length).toBe(callsAfterUnmount);
  });

  it('卸载后 resolve 的在途请求被守卫丢弃：setNotifications 根本不被调用（updater 间谍鉴别）', async () => {
    // 鉴别力设计（reviewer LOW#6）：React 18 对已卸载组件的 setState 不再渲染，
    // 但 dispatchSetState 的 eager-bailout 优化仍会同步执行一次函数 updater
    //（本环境实测：卸载后 setState(fn) → fn 被调用 1 次）。因此「卸载后晚
    // resolve」可以用 mergeNotifications 间谍做出有鉴别力的断言：
    // - 守卫有效：晚 resolve 被 isCurrent 拦截，setNotifications 不被调用
    //   → 间谍零新增调用；
    // - 去掉守卫：setNotifications((prev) => mergeNotifications(...)) 执行，
    //   eager 求值调用一次间谍 → 下面的断言必然失败。
    // （注：StrictMode 在本 react-test-renderer 18.3.1 环境不会双调用 effect，
    //  故不能用双挂载代际场景做鉴别。）
    const mergeSpy = notificationsLib.mergeNotifications as jest.Mock;
    let resolveStored!: (v: DshNotificationRecord[]) => void;
    mocked.getStoredNotifications.mockImplementation(
      () => new Promise<DshNotificationRecord[]>((res) => { resolveStored = res; }),
    );
    const tree = renderHook();
    expect(mocked.getStoredNotifications).toHaveBeenCalledTimes(1);
    expect(result!.notifications).toEqual([]);
    expect(mergeSpy).not.toHaveBeenCalled(); // 加载未完成，尚无 merge
    act(() => {
      tree.unmount();
    });
    // 卸载之后才 resolve：守卫必须拦截 —— setNotifications 不得被调用，
    // 因此 mergeNotifications updater 间谍不得有任何新增调用
    resolveStored([rec('late', 100)]);
    await act(async () => {
      await flushMicrotasks();
    });
    expect(mergeSpy).not.toHaveBeenCalled();
    // 卸载前渲染的值保持不变
    expect(result!.notifications).toEqual([]);
  });
});