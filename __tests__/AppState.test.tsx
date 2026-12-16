/**
 * AppState 行为测试：隧道停止由原生负责（最后一个 Activity onStop）。
 *
 * - background / inactive → 不调用 stopTunnel / getTunnelStatus（JS 不再停隧道）；
 * - active → 调用 getTunnelStatus() 刷新状态并 setStatus：
 *     刷新后 state!=='connected'（且浏览页 tunnel 模式）→ 显示「隧道已断开，点击重连」提示；
 *     刷新后 state==='connected' → 不显示提示；
 *     getTunnelStatus 抛错（原生模块缺失）→ 静默降级，不崩；
 * - 原生事件（DSHTunnelStatusChanged idle）→ 状态随之更新。
 *
 * AppState 通过 spyOn(AppState, 'addEventListener') 拦截并手动触发；
 * 隧道原生模块 (../src/native/tunnel) 与连接流程 (../src/lib/connect) 使用 jest.mock。
 */
import { jest, it, expect, describe, beforeEach, afterEach } from '@jest/globals';
import 'react-native';

// react-native-webview 以 ESM 发布且 jest 默认不转换 node_modules，
// 与冒烟测试一致，替换为轻量 stub。
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    WebView: (props: Record<string, unknown>) => React.createElement(View, props, null),
    WebViewNavigation: {},
  };
});

jest.mock('../src/native/tunnel', () => {
  // 闭包内的状态对象：测试经 __mockState 读写，避免 require 自身导致递归。
  const state = { listeners: [] as Array<(s: any) => void> };
  return {
    __esModule: true,
    __mockState: state,
    onTunnelStatusChanged: jest.fn((listener: (s: any) => void) => {
      state.listeners.push(listener);
      return {
        remove: jest.fn(() => {
          state.listeners = state.listeners.filter((l) => l !== listener);
        }),
      };
    }),
    stopTunnel: jest.fn(async () => ({
      state: 'idle',
      localPort: null,
      sshHost: 'ssh.example.com',
      sshPort: 22,
      remoteHost: '127.0.0.1',
      remotePort: 3080,
    })),
    getTunnelStatus: jest.fn(async () => ({
      state: 'idle',
      localPort: null,
      sshHost: 'ssh.example.com',
      sshPort: 22,
      remoteHost: '127.0.0.1',
      remotePort: 3080,
    })),
    probeHostKey: jest.fn(async () => {
      throw new Error('probeHostKey not implemented in test');
    }),
    getTrustedHostKey: jest.fn(async () => null),
    startTunnel: jest.fn(async () => ({
      state: 'connected',
      localPort: 54321,
      sshHost: 'ssh.example.com',
      sshPort: 22,
      remoteHost: '127.0.0.1',
      remotePort: 3080,
    })),
    trustHostKey: jest.fn(async () => {}),
    forgetHostKey: jest.fn(async () => {}),
    saveState: jest.fn(async () => {}),
    loadState: jest.fn(async () => null),
    setSecret: jest.fn(async () => {}),
    getSecret: jest.fn(async () => null),
    deleteSecret: jest.fn(async () => {}),
    DSHTunnelMissingError: class DSHTunnelMissingError extends Error {},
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

jest.mock('../src/state/storage', () => {
  const { DEFAULT_STATE } = jest.requireActual<typeof import('../src/state/types')>('../src/state/types');
  const valid = {
    ...DEFAULT_STATE,
    direct: { host: 'example.com', port: 3080 },
    tunnel: {
      ...DEFAULT_STATE.tunnel,
      enabled: true,
      sshHost: 'ssh.example.com',
      sshPort: 22,
      sshUser: 'tunnel-user',
      authType: 'password' as const,
      remoteHost: '127.0.0.1',
      remotePort: 3080,
      localPort: 0,
    },
    rememberSecrets: false,
    textZoom: 100,
  };
  return {
    __esModule: true,
    loadPortalState: jest.fn(async () => ({ state: valid, error: null })),
    savePortalState: jest.fn(async () => {}),
  };
});

jest.mock('../src/lib/connect', () => ({
  __esModule: true,
  connect: jest.fn(async () => ({
    ok: true,
    mode: 'tunnel',
    tofuTrusted: true,
    warnings: [],
    status: {
      state: 'connected',
      localPort: 54321,
      sshHost: 'ssh.example.com',
      sshPort: 22,
      remoteHost: '127.0.0.1',
      remotePort: 3080,
    },
  })),
}));

import { AppState } from 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import App from '../App';
import { stopTunnel, getTunnelStatus } from '../src/native/tunnel';
import type { TunnelStatus } from '../src/native/tunnel';
import { connect } from '../src/lib/connect';
import { nextDelayMs } from '../src/lib/reconnect';

const stopTunnelMock = stopTunnel as jest.MockedFunction<typeof stopTunnel>;
const getTunnelStatusMock = getTunnelStatus as jest.MockedFunction<typeof getTunnelStatus>;
const connectMock = connect as jest.MockedFunction<typeof connect>;

const tunnelMockState = (jest.requireMock('../src/native/tunnel') as {
  __mockState: { listeners: Array<(s: TunnelStatus) => void> };
}).__mockState;

const base = {
  sshHost: 'ssh.example.com',
  sshPort: 22,
  remoteHost: '127.0.0.1',
  remotePort: 3080,
};
const idleStatus = (): TunnelStatus => ({ state: 'idle', localPort: null, ...base });
const connectedStatus = (): TunnelStatus => ({ state: 'connected', localPort: 54321, ...base });

const flushMicrotasks = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

// react-test-renderer 的 toJSON 产出嵌套树；递归取全部文本用于断言状态条。
const allText = (node: any): string => {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(allText).join('');
  if (typeof node === 'object') {
    // react-test-renderer toJSON: { type, props, children }（children 可能在顶层）
    const kids = node.children ?? node.props?.children;
    if (kids == null) return '';
    return allText(kids);
  }
  return '';
};

describe('AppState：隧道停止由原生负责，JS 仅刷新状态', () => {
  let appStateHandlers: Array<(next: string) => void> = [];
  let addEventListenerSpy: ReturnType<typeof jest.spyOn> | null = null;

  let prevCurrentState: unknown;
  beforeEach(() => {
    appStateHandlers = [];
    tunnelMockState.listeners = [];
    jest.useFakeTimers();
    // 测试环境下 AppState.currentState 为 undefined；真机上始终是已定义的值。
    // 模拟「前台」状态（H1 修复后的实现会校验当前前台状态）。
    prevCurrentState = (AppState as any).currentState;
    (AppState as any).currentState = 'active';
    getTunnelStatusMock.mockReset().mockResolvedValue(idleStatus());
    stopTunnelMock.mockClear();
    connectMock.mockClear();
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

  const emitAppState = (next: 'active' | 'inactive' | 'background') => {
    act(() => {
      for (const h of [...appStateHandlers]) h(next);
    });
  };

  const emitTunnelStatus = (s: TunnelStatus) => {
    act(() => {
      for (const l of [...tunnelMockState.listeners]) l(s);
    });
  };

  const mountApp = async () => {
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderer.create(<App />);
      await flushMicrotasks();
    });
    expect(tree).toBeDefined();
    return tree!;
  };

  const connectToBrowse = async (tree: renderer.ReactTestRenderer) => {
    const connectNode = tree.root
      .findAllByProps({ testID: 'connect-button' })
      .find((n) => typeof n.props.onPress === 'function');
    expect(connectNode).toBeDefined();
    await act(async () => {
      connectNode!.props.onPress();
      await flushMicrotasks();
    });
    // 连接成功 → 浏览页渲染 WebView（stub）
    const webviews = tree.root.findAllByProps({ testID: 'webview' });
    expect(webviews.length).toBeGreaterThanOrEqual(1);
  };

  it('background 不调用 stopTunnel / getTunnelStatus（原生负责停隧道），且不安排延迟 stop', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    emitAppState('background');
    await act(async () => {
      jest.advanceTimersByTime(15000);
      await flushMicrotasks();
    });

    expect(stopTunnelMock).not.toHaveBeenCalled();
    expect(getTunnelStatusMock).not.toHaveBeenCalled();
    tree.unmount();
  });

  it('active：调用 getTunnelStatus，idle → 显示可重连提示', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    getTunnelStatusMock.mockResolvedValue(idleStatus());
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });

    expect(getTunnelStatusMock).toHaveBeenCalledTimes(1);
    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBeGreaterThanOrEqual(1);
    // 状态已被刷新：状态条显示未连接
    expect(allText(tree.toJSON())).toContain('未连接');
    tree.unmount();
  });

  it('active：getTunnelStatus 返回 connected → 不显示提示', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    getTunnelStatusMock.mockResolvedValue(connectedStatus());
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });

    expect(getTunnelStatusMock).toHaveBeenCalledTimes(1);
    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBe(0);
    expect(allText(tree.toJSON())).toContain('已连接');
    tree.unmount();
  });

  it('inactive 不调用 stopTunnel / getTunnelStatus', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    emitAppState('inactive');
    await act(async () => {
      jest.advanceTimersByTime(5000);
      await flushMicrotasks();
    });

    expect(stopTunnelMock).not.toHaveBeenCalled();
    expect(getTunnelStatusMock).not.toHaveBeenCalled();
    tree.unmount();
  });

  it('active：getTunnelStatus 抛错（原生模块缺失）→ 静默降级，不崩', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    getTunnelStatusMock.mockRejectedValue(new Error('DSHTunnel 不可用'));
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });

    // 不崩；状态保持原值（已连接），且不显示重连提示
    expect(getTunnelStatusMock).toHaveBeenCalledTimes(1);
    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBe(0);
    expect(allText(tree.toJSON())).toContain('已连接');
    tree.unmount();
  });

  it('原生事件（DSHTunnelStatusChanged idle）→ 状态随之更新', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(allText(tree.toJSON())).toContain('已连接');

    emitTunnelStatus(idleStatus());

    // 未经过 AppState 回调，状态条应立即显示未连接
    expect(allText(tree.toJSON())).toContain('未连接');
    expect(getTunnelStatusMock).not.toHaveBeenCalled();
    tree.unmount();
  });

/**
 * H1：AppState 回调中 getTunnelStatus() pending 期间的竞态。
 * 修复前：active 时 void (async () => { const s = await getTunnelStatus(); ...) 无代际/前台/浏览页校验，
 * 回调 promise resolve 后仍会 setStatus/setForegroundPrompt/startAutoRetry，
 * 即使用户已在等待期间断开/返回（screen 已变 connect）或再次进入后台。
 * 修复后：epoch 失效 + AppState.currentState 复核 + stateRef 浏览页复核，任一不符即 return。
 */
describe('H1：getTunnelStatus 在 pending 期间的竞态', () => {
  it('H1-A：getTunnelStatus pending → 用户断开（screen→connect）→ resolve 后不启动自动重连、不回到 browse UI', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let resolveStatus!: (s: TunnelStatus) => void;
    getTunnelStatusMock.mockImplementation(
      () => new Promise<TunnelStatus>((res) => { resolveStatus = res; }),
    );

    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getTunnelStatusMock).toHaveBeenCalledTimes(1);

    // 用户在 getTunnelStatus 挂起期间断开（取消自动重连并停隧道，screen→connect）
    const disconnectBtn = tree.root.findAllByProps({ testID: 'status-disconnect' })[0];
    await act(async () => {
      disconnectBtn.props.onPress();
      await flushMicrotasks();
    });
    expect(stopTunnelMock).toHaveBeenCalled();

    // getTunnelStatus 最终 resolve（idle）——不得启动自动重连、不得回到 browse UI
    await act(async () => {
      resolveStatus(idleStatus());
      await flushMicrotasks();
    });
    await act(async () => {
      jest.advanceTimersByTime(120000);
      await flushMicrotasks();
    });

    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(allText(tree.toJSON())).not.toContain('隧道已断开');
    // 回到 connect 屏（WebView 已卸载，connect-button 出现）
    const connectButtons = tree.root.findAllByProps({ testID: 'connect-button' });
    expect(connectButtons.length).toBeGreaterThanOrEqual(1);
    const webviews = tree.root.findAllByProps({ testID: 'webview' });
    expect(webviews.length).toBe(0);
    tree.unmount();
  });

  it('H1-B：getTunnelStatus pending → 再次进入后台 → resolve 后不启动自动重连（后台不得 JS stopTunnel）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let resolveStatus!: (s: TunnelStatus) => void;
    getTunnelStatusMock.mockImplementation(
      () => new Promise<TunnelStatus>((res) => { resolveStatus = res; }),
    );

    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getTunnelStatusMock).toHaveBeenCalledTimes(1);

    // 再次进入后台：代际递增使 pending resolve 失效，并清掉已排程 timer；后台不调用 stopTunnel
    (AppState as any).currentState = 'background';
    emitAppState('background');
    expect(stopTunnelMock).not.toHaveBeenCalled();

    await act(async () => {
      resolveStatus(idleStatus());
      await flushMicrotasks();
    });
    await act(async () => {
      jest.advanceTimersByTime(120000);
      await flushMicrotasks();
    });

    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(stopTunnelMock).not.toHaveBeenCalled();
    tree.unmount();
  });

  it('H1-C：getTunnelStatus 正常 resolve（idle）→ 自动重连照常触发（防过度抑制）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let resolveStatus!: (s: TunnelStatus) => void;
    getTunnelStatusMock.mockImplementation(
      () => new Promise<TunnelStatus>((res) => { resolveStatus = res; }),
    );

    emitAppState('active');
    await act(async () => {
      resolveStatus(idleStatus());
      await flushMicrotasks();
    });

    // 自动重连通知出现、connect 尚未被新调用（按退避排程）
    expect(allText(tree.toJSON())).toContain('自动重连中');
    expect(connectMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(nextDelayMs(1));
      await flushMicrotasks();
    });
    // 自动重连真正触发了 connect（不被过度抑制）
    expect(connectMock).toHaveBeenCalledTimes(2);
    tree.unmount();
  });
});
});
