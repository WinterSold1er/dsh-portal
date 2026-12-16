/**
 * App 自动重连状态机测试：
 * - a) 隧道 browse 页 status error(SSH_UNREACHABLE) → 退避后 connect → 成功 → connected + 自动重连状态清除，
 *   且 WebView 不重挂载（静默重连：不 bump reloadKey；重连尝试携带首次成功固定的本地端口）；
 * - b) 第 1 次重连失败 → 按退避再试；第 8 次后停止并显示手动重连按钮/文案；
 * - c) AUTH_FAILED（不可重试）→ 不自动重连；
 * - d) 用户断开（handleDisconnect）→ 取消，不重连；
 * - e) AppState active 且 idle → 触发自动重连；
 * - f) 重连尝试携带固定端口；端口确实变化（pin 失效回退）时 WebView 的 url 由 URL 变化自然导航到新端口。
 *
 * 与 AppState.test.tsx 相同的 mock 方式：mock 原生 tunnel 模块 / storage / secrets / react-native-webview。
 * 手动 connect 失败/成功通过 connectMock 按测试注入。
 */
import { jest, it, expect, describe, beforeEach, afterEach } from '@jest/globals';
import 'react-native';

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
  connect: jest.fn(),
}));

import { AppState } from 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import App from '../App';
import { stopTunnel, getTunnelStatus } from '../src/native/tunnel';
import type { TunnelStatus } from '../src/native/tunnel';
import { connect } from '../src/lib/connect';
import { MAX_AUTO_ATTEMPTS, nextDelayMs } from '../src/lib/reconnect';

const connectMock = connect as jest.MockedFunction<typeof connect>;
const stopTunnelMock = stopTunnel as jest.MockedFunction<typeof stopTunnel>;
const getTunnelStatusMock = getTunnelStatus as jest.MockedFunction<typeof getTunnelStatus>;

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
const errorStatus = (code: string): TunnelStatus => ({
  state: 'error',
  localPort: null,
  errorCode: code,
  ...base,
});

const successResult = (localPort = 54321) => ({
  ok: true as const,
  mode: 'tunnel' as const,
  tofuTrusted: true,
  warnings: [],
  status: { state: 'connected' as const, localPort, ...base },
});

const failureResult = (code: string, message: string) => ({
  ok: false as const,
  code,
  message,
});

const flushMicrotasks = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve();
};

const allText = (node: any): string => {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(allText).join('');
  if (typeof node === 'object') {
    const kids = node.children ?? node.props?.children;
    if (kids == null) return '';
    return allText(kids);
  }
  return '';
};

const findWebview = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAllByProps({ testID: 'webview' })[0];

describe('App 自动重连状态机', () => {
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
    connectMock.mockReset().mockResolvedValue(successResult(54321));
    getTunnelStatusMock.mockReset().mockResolvedValue(idleStatus());
    stopTunnelMock.mockClear();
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
    tunnelMockState.listeners = [];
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
    const webviews = tree.root.findAllByProps({ testID: 'webview' });
    expect(webviews.length).toBeGreaterThanOrEqual(1);
  };

  const advanceAndFlush = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
      await flushMicrotasks();
    });
  };

  it('a) 隧道 browse 后 status error(SSH_UNREACHABLE) → 退避后 connect 成功 → 状态 connected、自动重连状态清除、WebView 不重挂载（静默重连）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    const webviewBefore = findWebview(tree);
    const uriBefore = (webviewBefore!.props as any).source.uri;

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    // 自动重连通知可见
    expect(allText(tree.toJSON())).toContain('自动重连中');
    expect(allText(tree.toJSON())).toContain('第 1/8 次');

    // 第 1 次尝试（1000ms）后成功
    await advanceAndFlush(nextDelayMs(1));

    expect(connectMock).toHaveBeenCalledTimes(2);
    // 第二个调用（自动重连）带 draft/secrets/confirmations 真实参数
    const [callArgs, confirmations] = connectMock.mock.calls[1];
    expect(callArgs.state.tunnel.enabled).toBe(true);
    expect(callArgs.state.tunnel.sshHost).toBe('ssh.example.com');
    expect(callArgs.secrets).toBeDefined();
    expect(callArgs.secrets.password).toBeDefined();
    expect(typeof confirmations.confirmTofu).toBe('function');
    expect(typeof confirmations.confirmMismatch).toBe('function');
    // 端口固定：配置 localPort=0 → 重连尝试携带首次成功固定的端口（54321）
    expect(callArgs.state.tunnel.localPort).toBe(54321);
    // 首次连接仍使用原始配置（localPort=0）——重连只传副本，绝不修改 draft
    expect(connectMock.mock.calls[0][0].state.tunnel.localPort).toBe(0);

    // 成功 → 状态 connected、自动重连通知清除
    expect(allText(tree.toJSON())).toContain('已连接');
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(allText(tree.toJSON())).not.toContain('自动重连失败');
    const webviewAfter = findWebview(tree);
    // 静默重连：不 bump reloadKey → WebView（key=reloadKey）不重挂载 → 实例身份不变
    expect(webviewAfter).toBe(webviewBefore);
    expect((webviewAfter!.props as any).source.uri).toBeTruthy();
    // 成功且端口未变 → url 不变
    expect((webviewAfter!.props as any).source.uri).toBe(uriBefore);
    tree.unmount();
  });

  it('b) 第 1 次重连失败 → 按退避再试；第 8 次后停止并给出手动重连入口', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    // 浏览成功后把 connect 切换为「永远失败 SSH_UNREACHABLE」
    connectMock.mockResolvedValue(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));

    for (let attempt = 1; attempt <= MAX_AUTO_ATTEMPTS; attempt++) {
      await advanceAndFlush(nextDelayMs(attempt));
      if (attempt < MAX_AUTO_ATTEMPTS) {
        // 还有下一次 → 通知指向下一次尝试
        expect(allText(tree.toJSON())).toContain(`第 ${attempt + 1}/8 次`);
      }
    }

    // 1 次初始 + 8 次自动重连
    expect(connectMock).toHaveBeenCalledTimes(1 + MAX_AUTO_ATTEMPTS);
    // 最终失败 → 手动重连文案与按钮
    expect(allText(tree.toJSON())).toContain('自动重连失败');
    expect(allText(tree.toJSON())).toContain('SSH 不可达：请检查主机、端口与网络');
    expect(allText(tree.toJSON())).toContain('请手动重连');
    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBeGreaterThanOrEqual(1);
    tree.unmount();
  });

  it('c) AUTH_FAILED（不可重试）→ 不自动重连；错误照旧展示', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    emitTunnelStatus(errorStatus('AUTH_FAILED'));
    await advanceAndFlush(120000);

    // 只调用了 1 次（初始连接）
    expect(connectMock).toHaveBeenCalledTimes(1);
    // 错误照旧展示
    expect(allText(tree.toJSON())).toContain('认证失败');
    tree.unmount();
  });

  it('d) 用户断开（handleDisconnect）→ 自动重连被取消，不重连', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE')); // 排程第 1 次
    // 用户立即断开
    const disconnectBtn = tree.root.findAllByProps({ testID: 'status-disconnect' })[0];
    await act(async () => {
      disconnectBtn.props.onPress();
      await flushMicrotasks();
    });

    expect(stopTunnelMock).toHaveBeenCalled();
    await advanceAndFlush(120000);
    // 断开后永远不会自动重连；connect 只调用 1 次（初始）
    expect(connectMock).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('e) AppState active 且 idle → 触发自动重连（重置计数并重试）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    // 隧道已在后台被原生停掉（idle）
    getTunnelStatusMock.mockResolvedValue(idleStatus());
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });

    // 自动重连通知出现
    expect(allText(tree.toJSON())).toContain('自动重连中');

    await advanceAndFlush(nextDelayMs(1));
    // 自动重连成功
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(allText(tree.toJSON())).toContain('已连接');
    tree.unmount();
  });

  it('f) 重连尝试携带固定端口；端口确实变化（pin 失效回退）时 url 由 URL 变化自然导航（webview source.uri 断言）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);

    const webviewBefore = findWebview(tree);
    expect((webviewBefore!.props as any).source.uri).toBe('http://127.0.0.1:54321/');

    // 第一次重连：mock 返回新端口 54322（模拟 pin 失效回退到系统新分配端口）
    connectMock.mockResolvedValue(successResult(54322));
    emitTunnelStatus(errorStatus('FORWARD_FAILED'));
    await advanceAndFlush(nextDelayMs(1));

    // 本次自动重连尝试携带的是首次成功固定的端口（54321），而不是结果端口
    const [firstReconnectArgs] = connectMock.mock.calls[connectMock.mock.calls.length - 1];
    expect(firstReconnectArgs.state.tunnel.localPort).toBe(54321);

    // 结果端口变为 54322 → status.localPort 变化 → url 由 URL 变化自然导航（无需 reloadKey）
    const webviewAfter = findWebview(tree);
    expect((webviewAfter!.props as any).source.uri).toBe('http://127.0.0.1:54322/');

    // pin 已更新为 54322：下一次重连尝试应携带 54322
    connectMock.mockResolvedValue(successResult(54323));
    emitTunnelStatus(errorStatus('FORWARD_FAILED'));
    await advanceAndFlush(nextDelayMs(1));
    const [secondReconnectArgs] = connectMock.mock.calls[connectMock.mock.calls.length - 1];
    expect(secondReconnectArgs.state.tunnel.localPort).toBe(54322);
    const webviewFinal = findWebview(tree);
    expect((webviewFinal!.props as any).source.uri).toBe('http://127.0.0.1:54323/');
    tree.unmount();
  });


/**
 * C1：原生 start() 失败异步投递 DSHTunnelStatusChanged(ERROR) 的真实时序。
 * 修复前：自动重连第 8 次失败后「耗尽」仅写了 autoRetryExhaustedRef 供人读取，
 * 但该标志未被 onTunnelStatusChanged 消费——下一 tick 的延迟 ERROR 事件会因 scr==='browse'
 * 再启失败循环（从第 1 轮重新 8 次重试，永不停止）；手动重连失败后 finally 把 manualOperationRef
 * 置回 false，延迟 ERROR 事件同样会重新拉起自动重连。
 * 修复后：失败的 connect() 返回值后设抑制窗口（suppressAutoRetryUntilRef），且耗尽后
 * onTunnelStatusChanged 直接 return；用户手动操作/真正 connected 后才复位。
 */
describe('C1：原生 start() 失败延迟投递 ERROR 事件', () => {
  it('自动重连第 8 次失败后，原生延迟 ERROR 不启动新一轮（不再调用 connect），UI 显示手动重连入口', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    // 把 connect 切换为「永远失败 SSH_UNREACHABLE」
    connectMock.mockResolvedValue(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));

    for (let attempt = 1; attempt <= MAX_AUTO_ATTEMPTS; attempt++) {
      await advanceAndFlush(nextDelayMs(attempt));
    }
    const callsAfterExhaustion = connectMock.mock.calls.length;
    expect(callsAfterExhaustion).toBe(1 + MAX_AUTO_ATTEMPTS);

    // 让失败处记录的 3s 抑制窗口消退（Date.now 随 fake timers 前进，无需新 timer）
    await act(async () => {
      jest.advanceTimersByTime(4000);
      await flushMicrotasks();
    });

    // 原生 start() 异步投递的「自身 ERROR 事件」延迟到达（模拟下一帧 UI 线程投递）
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    // 推进足够长：若 erroneous 触发，第 1 次自动重连会在 nextDelayMs(1) 内发起 connect
    await act(async () => {
      jest.advanceTimersByTime(120000);
      await flushMicrotasks();
    });

    expect(connectMock.mock.calls.length).toBe(callsAfterExhaustion);
    //  UI 显示手动重连入口（不显示自动重连通知）
    expect(allText(tree.toJSON())).toContain('请手动重连');
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBeGreaterThanOrEqual(1);
    tree.unmount();
  });

  it('手动重连（已耗尽后）失败后，延迟 ERROR 不启动自动重连', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    connectMock.mockResolvedValue(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    for (let attempt = 1; attempt <= MAX_AUTO_ATTEMPTS; attempt++) {
      await advanceAndFlush(nextDelayMs(attempt));
    }
    const callsBeforeManual = connectMock.mock.calls.length;
    expect(callsBeforeManual).toBe(1 + MAX_AUTO_ATTEMPTS);

    // 耗尽后手动重连按钮可见；点击触发手动重连（失败）
    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      reconnectButtons[0].props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(callsBeforeManual + 1);

    // 手动失败后，原生 start() 的「自身 ERROR 事件」延迟到达（suppress 窗口内）
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await act(async () => {
      jest.advanceTimersByTime(120000);
      await flushMicrotasks();
    });

    // 不再启动新一轮自动重连；手动重连入口仍可见（手动重连失败的原始文案 + 按钮）；无自动重连通知
    expect(connectMock.mock.calls.length).toBe(callsBeforeManual + 1);
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(allText(tree.toJSON())).toContain('SSH 不可达');
    const reconnectButtonsAfter = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtonsAfter.length).toBeGreaterThanOrEqual(1);
    tree.unmount();
  });

  it('耗尽后手动重连（成功）→ 耗尽/抑制被复位 → 后续可重试 ERROR 可重新触发自动重连', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    connectMock.mockResolvedValue(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    for (let attempt = 1; attempt <= MAX_AUTO_ATTEMPTS; attempt++) {
      await advanceAndFlush(nextDelayMs(attempt));
    }
    const callsAfterExhaustion = connectMock.mock.calls.length;

    // 修复后：手动重连成功会清零抑制窗口（H1-NEW）——不再需要推进 4000ms 绕过窗口。
    // 若恢复到旧的「成功后抑制窗口未清零」行为，下方时间线内的断线会被吞掉而非触发重连。
    connectMock.mockResolvedValue(successResult(54321));
    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      reconnectButtons[0].props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(callsAfterExhaustion + 1);

    // 后续可重试 ERROR 事件（非耗尽、非 suppress）→ 自动重连重新触发
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    expect(allText(tree.toJSON())).toContain('自动重连中');

    await act(async () => {
      jest.advanceTimersByTime(nextDelayMs(1));
      await flushMicrotasks();
    });
    // 重新触发了自动重连的第 1 次尝试（connect 再次被调用）
    expect(connectMock).toHaveBeenCalledTimes(callsAfterExhaustion + 2);
    tree.unmount();
  });

  it('第 1 次自动重连失败 → 第 2 次成功（窗口内）→ 成功后紧邻真实断线 → 自动重连必须被触发', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    // 第 1 次自动重连失败；之后重连成功
    let autoAttempt = 0;
    connectMock.mockImplementation(async () => {
      autoAttempt += 1;
      if (autoAttempt === 1) {
        return failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络');
      }
      return successResult(54321);
    });

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    // 第 1 次尝试（1000ms）失败 → 设置抑制窗口（t0+3000ms）
    await advanceAndFlush(nextDelayMs(1));
    expect(connectMock).toHaveBeenCalledTimes(2);

    // 第 2 次尝试（2000ms 后）成功——此刻已在第 1 次失败的押制窗口内
    await advanceAndFlush(nextDelayMs(2));
    expect(connectMock).toHaveBeenCalledTimes(3);

    // 成功后 500ms 内真实断线（同样在第 1 次失败的 3s 窗口内）→ 自动重连必须重新触发
    await act(async () => {
      jest.advanceTimersByTime(500);
      await flushMicrotasks();
    });
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    expect(allText(tree.toJSON())).toContain('自动重连中');

    await act(async () => {
      jest.advanceTimersByTime(nextDelayMs(1));
      await flushMicrotasks();
    });
    // 重新触发了自动重连的第 1 次尝试（最终 connect 调用数 = 1 初始 + 3 次自动 = 4）
    expect(connectMock).toHaveBeenCalledTimes(4);
    tree.unmount();
  });
});

/**
 * M1：取消清理。
 * 修复前：runAutoRetryAttempt 在飞行期间 epoch 变化时仅 return 丢弃结果，
 * 成功建立的隧道不被收尾（孤立隧道）；且自动重连在途时挂起的 TOFU/mismatch 确认
 * Promise 未被 resolve(false) 关闭弹窗。
 */
describe('M1：取消清理', () => {
  it('自动重连在途（connect 挂起）→ 断开 → resolve 成功 → stopTunnel 清理孤立隧道', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let resolveConnect!: (r: ReturnType<typeof successResult>) => void;
    connectMock.mockImplementation(() => new Promise((res) => { resolveConnect = res; }));
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await act(async () => {
      jest.advanceTimersByTime(nextDelayMs(1));
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);

    // 用户断开（取消自动重连；JS 路径 stopTunnel 一次）
    const disconnectBtn = tree.root.findAllByProps({ testID: 'status-disconnect' })[0];
    await act(async () => {
      disconnectBtn.props.onPress();
      await flushMicrotasks();
    });
    const stopCallsAfterDisconnect = stopTunnelMock.mock.calls.length;
    expect(stopCallsAfterDisconnect).toBeGreaterThanOrEqual(1);

    // 在途的自动重连 resolve 成功（隧道已建成）→ 过期尝试必须清理孤立隧道
    await act(async () => {
      resolveConnect(successResult(54322));
      await flushMicrotasks();
    });
    expect(stopTunnelMock.mock.calls.length).toBeGreaterThanOrEqual(stopCallsAfterDisconnect + 1);
    tree.unmount();
  });

  it('自动重连在途（connect 挂起）→ 切后台取消 → resolve 成功 → stopTunnel 清理孤立隧道（后台不得 JS stopTunnel）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let resolveConnect!: (r: ReturnType<typeof successResult>) => void;
    connectMock.mockImplementation(() => new Promise((res) => { resolveConnect = res; }));
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await act(async () => {
      jest.advanceTimersByTime(nextDelayMs(1));
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);

    // 切后台（原生负责停隧道；cancelAutoReconnect 使在途 epoch 失效）
    (AppState as any).currentState = 'background';
    emitAppState('background');
    expect(stopTunnelMock).not.toHaveBeenCalled();

    await act(async () => {
      resolveConnect(successResult(54322));
      await flushMicrotasks();
    });
    // 孤立隧道被清理
    expect(stopTunnelMock).toHaveBeenCalledTimes(1);
    tree.unmount();
  });

  it('自动重连在途挂起 TOFU 确认 → 断开取消 → 确认 Promise resolve(false) 且弹窗关闭', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let tofuResult: boolean | undefined;
    connectMock.mockImplementation(async (_args: unknown, confirmations: { confirmTofu: (fp: string) => Promise<boolean> }) => {
      const ok = await confirmations.confirmTofu('fingerprint-abc-123');
      tofuResult = ok;
      return failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络');
    });
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await act(async () => {
      jest.advanceTimersByTime(nextDelayMs(1));
      await flushMicrotasks();
    });
    // 确认弹窗已出现
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);

    // 用户断开 → 取消自动重连 → 挂起的确认被 resolve(false)、弹窗关闭
    const disconnectBtn = tree.root.findAllByProps({ testID: 'status-disconnect' })[0];
    await act(async () => {
      disconnectBtn.props.onPress();
      await flushMicrotasks();
    });

    expect(tofuResult).toBe(false);
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBe(0);
    tree.unmount();
  });

  it('手动重连在途挂起 → 用户断开 → resolve 成功 → stopTunnel 被调用且 browse UI 不安装', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let resolveConnect!: (r: any) => void;
    connectMock.mockImplementation(() => new Promise((res) => { resolveConnect = res; }));

    // 发出可重试 ERROR → 自动重连通知出现 → 重连按钮可见（手动重连前先显示提示）
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn).toBeDefined();

    // 点击重连 → 手动重连开始（connect 挂起）
    await act(async () => {
      reconnectBtn.props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);

    // 用户断开（用户取消手动重连）
    const disconnectBtn = tree.root.findAllByProps({ testID: 'status-disconnect' })[0];
    await act(async () => {
      disconnectBtn.props.onPress();
      await flushMicrotasks();
    });
    const stopCallsAfterDisconnect = stopTunnelMock.mock.calls.length;
    expect(stopCallsAfterDisconnect).toBeGreaterThanOrEqual(1);

    // 挂起的手动重连 resolve 成功（隧道已建成，但 epoch 已被断开作废）
    await act(async () => {
      resolveConnect(successResult(54322));
      await flushMicrotasks();
    });
    // 过期尝试必须清理孤立隧道
    expect(stopTunnelMock.mock.calls.length).toBeGreaterThanOrEqual(stopCallsAfterDisconnect + 1);
    // 不安装 browse UI（仍处于 connect 页，webview 不出现）
    expect(tree.root.findAllByProps({ testID: 'webview' }).length).toBe(0);
    tree.unmount();
  });

  it('手动重连挂起 TOFU 确认 → active（idle）→ ≥1500ms 后确认 → 不自动重连、结果正常安装、可再次重连', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    connectMock.mockImplementation(async (_args: unknown, confirmations: { confirmTofu: (fp: string) => Promise<boolean> }) => {
      const ok = await confirmations.confirmTofu('fingerprint-abc-123');
      expect(ok).toBe(true);
      return successResult(54322);
    });

    // 发出可重试 ERROR → 重连按钮可见
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn).toBeDefined();

    // 点击重连 → 手动重连开始（挂起在 TOFU 确认框；startTunnel 尚未调用，原生状态仍为 idle）
    await act(async () => {
      reconnectBtn.props.onPress();
      await flushMicrotasks();
    });
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);
    expect(connectMock).toHaveBeenCalledTimes(2);

    // 用户下拉通知栏（inactive）核对指纹 → 弹窗仍留存
    (AppState as any).currentState = 'inactive';
    emitAppState('inactive');
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);

    // 用户回到前台（active）——原生状态为 idle（TOFU 确认发生在 startTunnel 之前）
    (AppState as any).currentState = 'active';
    getTunnelStatusMock.mockResolvedValue(idleStatus());
    const callsBefore = connectMock.mock.calls.length;
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });

    // 推进 ≥1500ms 后自动重连的退避（1000ms）应该到期——若被错误启动，connect 调用将增加。
    await act(async () => {
      jest.advanceTimersByTime(1500);
      await flushMicrotasks();
    });

    // 修复后：自动重连未被启动（connect 调用不增加 / 无「自动重连中」 / 弹窗仍留存）
    expect(connectMock).toHaveBeenCalledTimes(callsBefore);
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);

    // 用户确认 TOFU（指纹已核对）→ 手动重连正常完成
    const confirmBtn = tree.root.findAllByProps({ testID: 'tofu-confirm' })[0];
    await act(async () => {
      confirmBtn.props.onPress();
      await flushMicrotasks();
    });

    // 结果正常安装（webview 显示 54322 端口）、未被误判过期、未 stopTunnel
    expect(tree.root.findAllByProps({ testID: 'webview' }).length).toBeGreaterThanOrEqual(1);
    const webview = findWebview(tree);
    expect((webview!.props as any).source.uri).toBe('http://127.0.0.1:54322/');
    expect(stopTunnelMock).not.toHaveBeenCalled();
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(allText(tree.toJSON())).not.toContain('自动重连中');

    // 后续可再次重连：回前台 + idle → 回前台提示/自动重连排程 → 再次手动重连接管 → 成功安装
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });
    const reconnectBtn2 = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn2).toBeDefined();
    connectMock.mockResolvedValue(successResult(54323));
    await act(async () => {
      // 程序化点击（与既有用例一致）：手动重连接管并取消自动重连
      reconnectBtn2.props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(3);
    const webview2 = findWebview(tree);
    expect((webview2!.props as any).source.uri).toBe('http://127.0.0.1:54323/');
    // 手动重连成功后自动重连通知清除、无残留状态
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    tree.unmount();
  });

  it('手动重连挂起 TOFU 确认 → active 事件到达 → 不调用 startAutoRetry、不覆盖 pendingResolve，确认后流程正常完成', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    connectMock.mockImplementation(async (_args: unknown, confirmations: { confirmTofu: (fp: string) => Promise<boolean> }) => {
      const ok = await confirmations.confirmTofu('fingerprint-abc-123');
      expect(ok).toBe(true);
      return successResult(54322);
    });

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn).toBeDefined();

    await act(async () => {
      reconnectBtn.props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);

    // 挂起在 TOFU 确认期间 AppState 回到前台（active）
    (AppState as any).currentState = 'active';
    getTunnelStatusMock.mockResolvedValue(idleStatus());
    emitAppState('active');
    await act(async () => {
      await flushMicrotasks();
    });

    // 未启动自动重连：connect 调用不增加、不显示「自动重连中」、弹窗不被覆盖
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);

    // 确认后流程正常完成
    const confirmBtn = tree.root.findAllByProps({ testID: 'tofu-confirm' })[0];
    await act(async () => {
      confirmBtn.props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);
    const webview = findWebview(tree);
    expect((webview!.props as any).source.uri).toBe('http://127.0.0.1:54322/');
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    tree.unmount();
  });

  it('手动重连在途断开（过期）→ 再次手动重连 → 过期 finally 不误清新操作 manualOperationRef/reconnectPending', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    // op #1：connect 挂起
    let resolveConnect1!: (r: any) => void;
    connectMock.mockImplementation(() => new Promise((res) => { resolveConnect1 = res; }));
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn).toBeDefined();
    await act(async () => {
      reconnectBtn.props.onPress(); // op #1：manualOperationRef=true，epoch=1
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);

    // 用户断开 → handleDisconnect（epoch 递增 → 2，manualOperationRef=false，reconnectPending=false）
    const disconnectBtn = tree.root.findAllByProps({ testID: 'status-disconnect' })[0];
    await act(async () => {
      disconnectBtn.props.onPress();
      await flushMicrotasks();
    });

    // 重新连接回到 browse（handleConnected 的正常路径）
    connectMock.mockResolvedValue(successResult(54324));
    const connectBtn = tree.root.findAllByProps({ testID: 'connect-button' })[0];
    expect(connectBtn).toBeDefined();
    await act(async () => {
      connectBtn.props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(3);
    expect(tree.root.findAllByProps({ testID: 'webview' }).length).toBeGreaterThanOrEqual(1);

    // op #2：另一次手动重连（TOFU 挂起，epoch=3）
    connectMock.mockImplementation(async (_args: unknown, confirmations: { confirmTofu: (fp: string) => Promise<boolean> }) => {
      const ok = await confirmations.confirmTofu('fingerprint-op2');
      expect(ok).toBe(true);
      return successResult(54326);
    });
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn2 = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn2).toBeDefined();
    await act(async () => {
      reconnectBtn2.props.onPress(); // op #2：epoch=3，manualOperationRef=true，reconnectPending=true
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(4);
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);

    // op #1 settle（成功但已过期）→ 过期 finally 不得复位 manualOperationRef/reconnectPending
    await act(async () => {
      resolveConnect1(successResult(54325));
      await flushMicrotasks();
    });
    // op #1 settle 后：过期 finally 未误清新操作状态 ——
    // op #2 的 TOFU 确认弹窗仍留存（pending 不被 op #1 覆盖）
    expect(tree.root.findAllByProps({ testID: 'tofu-confirm' }).length).toBeGreaterThanOrEqual(1);
    expect(connectMock).toHaveBeenCalledTimes(4);

    // 关键行为断言：manualOperationRef 仍为 true（op #2 在途）——
    // 若过期的 finally 错误清零该标志，下方错误事件会重新排程自动重连（自动重连中出现）。
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await act(async () => {
      await flushMicrotasks();
    });
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(connectMock).toHaveBeenCalledTimes(4);

    // op #2 确认 TOFU → 流程正常完成（安装结果）
    const confirmBtn2 = tree.root.findAllByProps({ testID: 'tofu-confirm' })[0];
    await act(async () => {
      confirmBtn2.props.onPress();
      await flushMicrotasks();
    });
    // op #2 已过期扫描不清：结果正常安装、未被误判过期、未 stopTunnel 误判
    expect(connectMock).toHaveBeenCalledTimes(4);
    const webview = findWebview(tree);
    expect((webview!.props as any).source.uri).toBe('http://127.0.0.1:54326/');
    expect(allText(tree.toJSON())).not.toContain('重连中…');
    tree.unmount();
  });

  it('自动重连在途 → 用户取消（inactive）→ resolve 失败 → 延迟 ERROR 不得重新排程', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    let resolveConnect!: (r: any) => void;
    connectMock.mockImplementation(() => new Promise((res) => { resolveConnect = res; }));
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await act(async () => {
      jest.advanceTimersByTime(nextDelayMs(1));
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2); // 自动重连第 1 次在途

    // 用户切入 inactive（下拉通知栏/分屏，仍在 browse 屏）→ 取消自动重连
    (AppState as any).currentState = 'inactive';
    emitAppState('inactive');

    // 在途尝试 resolve 失败（用户已取消）→ 必须先设置抑制窗口再丢弃
    await act(async () => {
      resolveConnect(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));
      await flushMicrotasks();
    });

    // 原生 start() 异步投递的「自身 ERROR 事件」延迟到达（inactive 状态下应被抑制）
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await act(async () => {
      jest.advanceTimersByTime(120000);
      await flushMicrotasks();
    });
    // 不得重新排程：connect 仍只调用 2 次（初始 1 + 1 次自动重连）
    expect(connectMock).toHaveBeenCalledTimes(2);
    tree.unmount();
  });
});
});
