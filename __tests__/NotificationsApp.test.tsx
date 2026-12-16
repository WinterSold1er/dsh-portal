/**
 * App 集成测试（通知链路）：mock ../src/native/notifications 包装层 +
 * 原生 tunnel/storage/secrets + react-native-webview（与其他 App 测试一致），
 * 验证：
 * - 实时通知横幅出现并可关闭（关闭后 latest 清除）；
 * - 权限未授予时顶层横幅与卡片引导出现，按钮调用 openListenerSettings；
 * - 连接页卡片渲染历史通知，「清空通知」调用 clearStoredNotifications 并清空列表；
 * - 原生模块缺失：App 正常渲染连接页，卡片显示不可用提示，无横幅、零调用；
 * - 通知链路失败不破坏既有连接页功能。
 *
 * testID 计数过滤宿主节点（react-test-renderer 会同时匹配组合组件与宿主）；
 * 卸载必须包在 act 内（否则 effect 清理不执行，hook 的轮询 interval 会泄漏）。
 */
import { jest, describe, it, beforeEach, afterEach, expect } from '@jest/globals';
import 'react-native';

// react-native-webview 以 ESM 发布且 jest 默认不转换 node_modules，替换为轻量 stub。
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    WebView: (props: Record<string, unknown>) => React.createElement(View, props, null),
    WebViewNavigation: {},
  };
});

jest.mock('../src/native/notifications', () => {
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

jest.mock('../src/native/tunnel', () => ({
  __esModule: true,
  onTunnelStatusChanged: jest.fn(() => ({ remove: jest.fn() })),
  getTunnelStatus: jest.fn(async () => ({
    state: 'idle',
    localPort: null,
    sshHost: '',
    sshPort: 22,
    remoteHost: '127.0.0.1',
    remotePort: 3080,
  })),
  stopTunnel: jest.fn(async () => ({
    state: 'idle',
    localPort: null,
    sshHost: '',
    sshPort: 22,
    remoteHost: '127.0.0.1',
    remotePort: 3080,
  })),
  ensureKey: jest.fn(async () => ({
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockNotificationsTest dsh-portal',
    fingerprintSha256: 'SHA256:mockNotifications',
    algorithm: 'ssh-ed25519',
    keyPath: '/data/mock/id_ed25519',
  })),
  probeHostKey: jest.fn(),
  getTrustedHostKey: jest.fn(async () => null),
  startTunnel: jest.fn(),
  trustHostKey: jest.fn(),
  forgetHostKey: jest.fn(),
  saveState: jest.fn(async () => {}),
  loadState: jest.fn(async () => null),
  setSecret: jest.fn(async () => {}),
  getSecret: jest.fn(async () => null),
  deleteSecret: jest.fn(async () => {}),
  copyToClipboard: jest.fn(async () => {}),
  regenerateKey: jest.fn(),
  getPublicKey: jest.fn(),
  DSHTunnelMissingError: class DSHTunnelMissingError extends Error {},
}));

jest.mock('../src/state/storage', () => {
  const { DEFAULT_STATE } = jest.requireActual<
    typeof import('../src/state/types')
  >('../src/state/types');
  return {
    __esModule: true,
    loadPortalState: jest.fn(async () => ({ state: DEFAULT_STATE, error: null })),
    savePortalState: jest.fn(async () => {}),
  };
});

jest.mock('../src/state/secrets', () => ({
  __esModule: true,
  SECRET_KEYS: { password: 'k-password', privateKey: 'k-privateKey', passphrase: 'k-passphrase' },
  EMPTY_SECRETS: { password: '', privateKey: '', passphrase: '' },
  loadSecrets: jest.fn(async () => ({
    secrets: { password: '', privateKey: '', passphrase: '' },
    warnings: [],
  })),
  saveSecrets: jest.fn(async () => []),
  clearInMemorySecrets: jest.fn(),
}));

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';
import * as notificationsNative from '../src/native/notifications';
import App from '../App';
import { DshNotificationRecord } from '../src/lib/notifications';

const mockedNotifications = notificationsNative as jest.Mocked<typeof notificationsNative>;

let postedListener: ((record: DshNotificationRecord) => void) | null = null;
let appStateHandlers: Array<(next: string) => void> = [];
let addEventListenerSpy: { mockRestore(): void } | null = null;
let prevCurrentState: unknown;

function makeRec(id: string, postTime: number, overrides: Partial<DshNotificationRecord> = {}): DshNotificationRecord {
  return {
    id,
    key: `key-${id}`,
    packageName: 'com.wintersold1er.dshportal',
    channelId: 'dsh_events',
    notificationId: 1,
    postTime,
    receivedAt: postTime,
    title: null,
    text: null,
    bigText: null,
    structured: { v: 1, event: 'turn-complete', session: `session-${id}` },
    degradedReason: null,
    ...overrides,
  };
}

const flushMicrotasks = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const traverseText = (node: unknown): string => {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(traverseText).join('');
  if (typeof node === 'object') {
    const record = node as { children?: unknown; props?: { children?: unknown } };
    return traverseText(record.children ?? record.props?.children);
  }
  return '';
};

const allText = (tree: renderer.ReactTestRenderer): string => traverseText(tree.toJSON());

function hostCount(tree: renderer.ReactTestRenderer, testID: string): number {
  return tree.root
    .findAllByProps({ testID })
    .filter((n) => typeof n.type === 'string').length;
}

function pressNode(tree: renderer.ReactTestRenderer, testID: string): void {
  const nodes = tree.root.findAllByProps({ testID });
  const pressable = nodes.find((n) => typeof n.props.onPress === 'function');
  if (!pressable) throw new Error(`未找到 testID=${testID} 的可点击节点`);
  act(() => {
    (pressable.props as { onPress: () => void }).onPress();
  });
}

async function mountApp() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(<App />);
    await flushMicrotasks();
  });
  return tree;
}

function unmountTree(tree: renderer.ReactTestRenderer): void {
  act(() => {
    tree.unmount();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  postedListener = null;
  appStateHandlers = [];
  mockedNotifications.hasNotificationModule.mockReturnValue(true);
  mockedNotifications.isNotificationListenerGranted.mockResolvedValue(true);
  mockedNotifications.openNotificationListenerSettings.mockResolvedValue(undefined);
  mockedNotifications.getStoredNotifications.mockResolvedValue([]);
  mockedNotifications.clearStoredNotifications.mockResolvedValue(undefined);
  mockedNotifications.onNotificationPosted.mockImplementation((listener) => {
    postedListener = listener;
    return { remove: jest.fn() };
  });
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
  addEventListenerSpy?.mockRestore();
  appStateHandlers = [];
  (AppState as any).currentState = prevCurrentState;
});

describe('App — DSH 通知集成', () => {
  it('实时通知：横幅出现（事件标签+文本）、进入卡片列表，关闭后横幅消失', async () => {
    const tree = await mountApp();
    expect(postedListener).not.toBeNull();
    expect(hostCount(tree, 'notification-banner')).toBe(0);

    const live = makeRec('live-1', 9000, {
      text: '等待你的输入',
      structured: { v: 1, event: 'needs-input', session: 'session-live', reason: 'question' },
    });
    act(() => {
      postedListener!(live);
    });
    await act(async () => {
      await flushMicrotasks();
    });

    expect(hostCount(tree, 'notification-banner')).toBe(1);
    expect(allText(tree)).toContain('需要输入');
    expect(allText(tree)).toContain('等待你的输入');
    // 实时事件同时进入连接页卡片列表
    expect(hostCount(tree, 'notification-item')).toBe(1);

    pressNode(tree, 'notification-banner-dismiss');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(hostCount(tree, 'notification-banner')).toBe(0);
    // 既有连接页功能不受影响
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    unmountTree(tree);
  });

  it('权限未授予：顶层横幅与卡片引导出现，按钮均调用 openListenerSettings', async () => {
    mockedNotifications.isNotificationListenerGranted.mockResolvedValue(false);
    const tree = await mountApp();

    expect(hostCount(tree, 'notification-permission-banner')).toBe(1);
    expect(allText(tree)).toContain('通知使用权已失效或未授予，无法读取 DSH 通知');

    pressNode(tree, 'notification-permission-grant');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(mockedNotifications.openNotificationListenerSettings).toHaveBeenCalledTimes(1);

    // 卡片内的「去授权」引导同样可用
    expect(hostCount(tree, 'notifications-grant-btn')).toBe(1);
    pressNode(tree, 'notifications-grant-btn');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(mockedNotifications.openNotificationListenerSettings).toHaveBeenCalledTimes(2);
    unmountTree(tree);
  });

  it('连接页卡片渲染历史通知；「清空通知」调用原生并清空列表', async () => {
    mockedNotifications.getStoredNotifications.mockResolvedValue([
      makeRec('stored-1', 3000, {
        text: '第 2 轮已完成',
        structured: { v: 1, event: 'turn-complete', session: 'session-s', turn: '2' },
      }),
    ]);
    const tree = await mountApp();

    expect(hostCount(tree, 'notifications-card')).toBe(1);
    expect(hostCount(tree, 'notification-item')).toBe(1);
    const text = allText(tree);
    expect(text).toContain('回合完成');
    expect(text).toContain('第 2 轮已完成');
    expect(text).toContain('session-s · 第 2 轮');
    // 历史加载不触发实时横幅；已授予状态可见
    expect(hostCount(tree, 'notification-banner')).toBe(0);
    expect(text).toContain('通知使用权已授予');

    expect(hostCount(tree, 'notifications-clear')).toBe(1);
    pressNode(tree, 'notifications-clear');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(mockedNotifications.clearStoredNotifications).toHaveBeenCalledTimes(1);
    expect(hostCount(tree, 'notification-item')).toBe(0);
    expect(hostCount(tree, 'notifications-empty')).toBe(1);
    unmountTree(tree);
  });

  it('原生模块缺失：App 正常渲染，卡片显示不可用提示，无横幅、零调用', async () => {
    mockedNotifications.hasNotificationModule.mockReturnValue(false);
    const tree = await mountApp();

    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    expect(hostCount(tree, 'notifications-unavailable')).toBe(1);
    expect(hostCount(tree, 'notification-banner')).toBe(0);
    expect(hostCount(tree, 'notification-permission-banner')).toBe(0);
    expect(mockedNotifications.getStoredNotifications).not.toHaveBeenCalled();
    expect(mockedNotifications.isNotificationListenerGranted).not.toHaveBeenCalled();
    expect(mockedNotifications.onNotificationPosted).not.toHaveBeenCalled();
    unmountTree(tree);
  });

  it('清空失败：卡片显示错误且列表保留（不假装成功）', async () => {
    mockedNotifications.getStoredNotifications.mockResolvedValue([makeRec('stored-1', 3000)]);
    const tree = await mountApp();
    mockedNotifications.clearStoredNotifications.mockRejectedValue(new Error('原生清空失败'));
    expect(hostCount(tree, 'notifications-clear')).toBe(1);
    pressNode(tree, 'notifications-clear');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(allText(tree)).toContain('原生清空失败');
    expect(hostCount(tree, 'notification-item')).toBe(1);
    unmountTree(tree);
  });
});

describe('App — 通知点击打开对话（sessionTarget 流程）', () => {
  it('实时通知横幅：「打开对话」记录会话目标并关闭横幅，连接页出现待处理提示', async () => {
    const tree = await mountApp();
    const live = makeRec('live-1', 9000, {
      text: '等待你的输入',
      structured: { v: 1, event: 'needs-input', session: 'session-live' },
    });
    act(() => {
      postedListener!(live);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(hostCount(tree, 'notification-banner')).toBe(1);
    expect(hostCount(tree, 'notification-banner-open')).toBe(1);

    pressNode(tree, 'notification-banner-open');
    await act(async () => {
      await flushMicrotasks();
    });
    // 横幅关闭（markLatestSeen），连接页显示待处理会话提示（含 session 前缀）
    expect(hostCount(tree, 'notification-banner')).toBe(0);
    expect(hostCount(tree, 'pending-session-hint')).toBe(1);
    const text = allText(tree);
    expect(text).toContain('已记录要打开的对话');
    expect(text).toContain('session-live');
    // 既有连接页功能不受影响
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    unmountTree(tree);
  });

  it('连接页卡片：有效 session 的条目显示「打开对话」，点击回传 record 并记录目标', async () => {
    mockedNotifications.getStoredNotifications.mockResolvedValue([
      makeRec('stored-1', 3000, {
        structured: { v: 1, event: 'turn-complete', session: 'session-stored' },
      }),
    ]);
    const tree = await mountApp();
    expect(hostCount(tree, 'notification-open-btn')).toBe(1);
    // 历史通知不触发横幅
    expect(hostCount(tree, 'notification-banner')).toBe(0);

    pressNode(tree, 'notification-open-btn');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(hostCount(tree, 'pending-session-hint')).toBe(1);
    expect(allText(tree)).toContain('session-stored');
    unmountTree(tree);
  });

  it('最新通知无有效 session：横幅不显示「打开对话」按钮（知道了保留）', async () => {
    const tree = await mountApp();
    const live = makeRec('live-2', 9000, {
      structured: { v: 1, event: 'turn-complete' }, // 无 session
    });
    act(() => {
      postedListener!(live);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(hostCount(tree, 'notification-banner')).toBe(1);
    expect(hostCount(tree, 'notification-banner-open')).toBe(0);
    expect(hostCount(tree, 'notification-banner-dismiss')).toBe(1);
    // 卡片条目同样不显示打开按钮
    expect(hostCount(tree, 'notification-open-btn')).toBe(0);
    unmountTree(tree);
  });
});