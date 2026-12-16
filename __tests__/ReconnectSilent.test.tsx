/**
 * 静默重连行为测试（冻结契约 C1–C6）：隧道重连成功后不得整页刷新 WebView。
 *
 * 契约（本文件断言的唯一依据，不迁就现状实现）：
 * - C1 自动重连成功：connect 收到的 state.tunnel.localPort === 上一次成功连接返回的
 *   status.localPort（配置 localPort===0 时端口被 pin）；成功后 WebView 不重挂载
 *   （reloadKey 不递增 → webview 实例身份不变）、页面 url 不变。
 * - C2 browse 内手动重连（点击「重连」按钮）成功：同样带 pinned 端口、同样不重挂载。
 * - C3 失败回退（仅 FORWARD_FAILED）：带 pinned 端口的尝试返回 FORWARD_FAILED（本机端口
 *   被占用/转发失败）后，下一次重试的 localPort 回到配置值 0（清除 pin，避免死端口），
 *   而不是继续旧端口。SSH_UNREACHABLE 等其余可重试失败与 pin 端口无关——保留 pin（见
 *   T-SILENT），防止短暂断网后第一次重试失败就换端口导致整页刷新。
 * - C4 用户断开（「断开」按钮）后 pin 清除：再次从连接页连接时 connect 收到配置值 0。
 * - C5 配置显式固定端口（localPort>0）：connect 始终收到配置端口，不被 pin 覆盖。
 * - C6 直连模式（mode='direct'）：无任何隧道 pin 副作用，URL/status 行为不变。
 *
 * mock 方式与 __tests__/AppReconnect.test.tsx 完全一致：mock 原生 tunnel 模块 /
 * storage / secrets / react-native-webview / src/lib/connect；jest fake timers
 * 推进退避时间；webview 以 testID="webview" 的 View 替身呈现，其实例身份变化
 * 即等价于 key={reloadKey} 触发的重挂载。
 *
 * 运行：npx jest __tests__/ReconnectSilent.test.tsx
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

// storage mock：loadPortalState 返回的内容由 __mockStore 驱动，各用例可在挂载前
// 修改 tunnel/direct 配置（如 localPort=8888 或 tunnel.enabled=false）。
// 与原生 tunnel mock 的 __mockState 同一手法；工厂闭包内创建，规避 jest hoisting 作用域限制。
jest.mock('../src/state/storage', () => {
  const { DEFAULT_STATE } = jest.requireActual<typeof import('../src/state/types')>('../src/state/types');
  const store = {
    direct: { ...DEFAULT_STATE.direct },
    tunnel: { ...DEFAULT_STATE.tunnel },
  };
  return {
    __esModule: true,
    __mockStore: store,
    loadPortalState: jest.fn(async () => ({
      state: {
        ...DEFAULT_STATE,
        direct: { ...store.direct },
        tunnel: { ...store.tunnel },
        rememberSecrets: false,
        textZoom: 100,
      },
      error: null,
    })),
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
import BrowseScreen from '../src/screens/BrowseScreen';
import { stopTunnel, getTunnelStatus } from '../src/native/tunnel';
import type { TunnelStatus } from '../src/native/tunnel';
import { connect } from '../src/lib/connect';
import { nextDelayMs, MAX_AUTO_ATTEMPTS } from '../src/lib/reconnect';
import { buildDirectUrl, buildTunnelUrl } from '../src/lib/url';

const connectMock = connect as jest.MockedFunction<typeof connect>;
const stopTunnelMock = stopTunnel as jest.MockedFunction<typeof stopTunnel>;
const getTunnelStatusMock = getTunnelStatus as jest.MockedFunction<typeof getTunnelStatus>;

const tunnelMockState = (jest.requireMock('../src/native/tunnel') as {
  __mockState: { listeners: Array<(s: TunnelStatus) => void> };
}).__mockState;

const storageMock = jest.requireMock('../src/state/storage') as {
  __mockStore: {
    direct: { host: string; port: number };
    tunnel: Record<string, unknown> & { localPort: number; enabled: boolean };
  };
};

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

/** 取 BrowseScreen 元素当前收到的 reloadKey（webview 以 key={reloadKey} 挂载于其中）。 */
const browseReloadKey = (tree: renderer.ReactTestRenderer): number =>
  (tree.root.findByType(BrowseScreen).props as { reloadKey: number }).reloadKey;

describe('静默重连（C1–C6）', () => {
  let appStateHandlers: Array<(next: string) => void> = [];
  let addEventListenerSpy: ReturnType<typeof jest.spyOn> | null = null;

  let prevCurrentState: unknown;
  beforeEach(() => {
    appStateHandlers = [];
    tunnelMockState.listeners = [];
    jest.useFakeTimers();
    // 测试环境下 AppState.currentState 为 undefined；模拟「前台」状态。
    prevCurrentState = (AppState as any).currentState;
    (AppState as any).currentState = 'active';
    // 默认配置：隧道模式、localPort=0（自动分配 → 触发 pin 契约）。各用例可覆写。
    storageMock.__mockStore.direct = { host: 'example.com', port: 3080 };
    storageMock.__mockStore.tunnel = {
      enabled: true,
      sshHost: 'ssh.example.com',
      sshPort: 22,
      sshUser: 'tunnel-user',
      authType: 'password',
      remoteHost: '127.0.0.1',
      remotePort: 3080,
      localPort: 0,
    };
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

  const pressButton = async (tree: renderer.ReactTestRenderer, testID: string) => {
    const node = tree.root.findAllByProps({ testID }).find((n) => typeof n.props.onPress === 'function');
    expect(node).toBeDefined();
    await act(async () => {
      node!.props.onPress();
      await flushMicrotasks();
    });
  };

  // ─────────────────────────────────────────────────────────────────────────
  it('C1 自动重连成功：connect 收到 pinned 端口（上次成功的 status.localPort），WebView 不重挂载、url 不变', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    // 首次连接成功 → status.localPort=54321（此后端口应被 pin）
    const webviewBefore = findWebview(tree);
    expect(webviewBefore).toBeDefined();
    const uriBefore = (webviewBefore!.props as any).source.uri;
    expect(uriBefore).toBe(buildTunnelUrl(54321));
    const reloadKeyBefore = browseReloadKey(tree);

    // 隧道断开（可重试错误）→ 排程自动重连
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    expect(allText(tree.toJSON())).toContain('自动重连中');

    // 第 1 次尝试（1000ms 退避后）成功，端口不变
    await advanceAndFlush(nextDelayMs(1));

    expect(connectMock).toHaveBeenCalledTimes(2);
    // C1 核心 1：自动重连的 connect 调用必须带 pinned 端口——
    // state.tunnel.localPort === 上一次成功连接返回的 status.localPort（配置为 0）
    const [retryArgs] = connectMock.mock.calls[1];
    expect(retryArgs.state.tunnel.localPort).toBe(54321);
    // pin 不得破坏 state 的其余配置
    expect(retryArgs.state.tunnel.sshHost).toBe('ssh.example.com');
    expect(retryArgs.state.tunnel.enabled).toBe(true);

    // C1 核心 2：成功后不再触发 WebView 重挂载（reloadKey 不递增 → 实例身份不变）
    const webviewAfter = findWebview(tree);
    expect(webviewAfter).toBeDefined();
    expect(webviewAfter).toBe(webviewBefore);
    expect(browseReloadKey(tree)).toBe(reloadKeyBefore);

    // C1 核心 3：页面 url 不变
    expect((webviewAfter!.props as any).source.uri).toBe(uriBefore);

    // 自动重连状态清除
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('C2 browse 内手动重连（点击「重连」）成功：带 pinned 端口、不重挂载', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    const webviewBefore = findWebview(tree);
    const uriBefore = (webviewBefore!.props as any).source.uri;
    const reloadKeyBefore = browseReloadKey(tree);

    // 发出可重试 ERROR → 重连按钮可见（与 AppReconnect.test.tsx 手动重连用例同一触发方式）
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn).toBeDefined();

    // 点击重连 → 手动重连成功（与上次成功同端口；此时尚无失败尝试，pin 仍有效）
    connectMock.mockResolvedValue(successResult(54321));
    await act(async () => {
      reconnectBtn.props.onPress();
      await flushMicrotasks();
    });

    expect(connectMock).toHaveBeenCalledTimes(2);
    // C2 核心 1：手动重连同样带 pinned 端口
    const [manualArgs] = connectMock.mock.calls[1];
    expect(manualArgs.state.tunnel.localPort).toBe(54321);

    // C2 核心 2：不重挂载、url 不变
    const webviewAfter = findWebview(tree);
    expect(webviewAfter).toBe(webviewBefore);
    expect(browseReloadKey(tree)).toBe(reloadKeyBefore);
    expect((webviewAfter!.props as any).source.uri).toBe(uriBefore);

    // 重连提示清除
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('C3 pinned 尝试以 FORWARD_FAILED 失败后：下一次重试的 localPort 回到配置值 0（清除 pin，避免死端口）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    // 首次成功 → pin=54321；此后所有自动重连尝试都失败（FORWARD_FAILED=本机端口被占用/转发失败）
    connectMock.mockResolvedValue(failureResult('FORWARD_FAILED', '端口转发失败：本地端口已被其他进程占用'));

    emitTunnelStatus(errorStatus('FORWARD_FAILED'));

    // 第 1 次尝试（1000ms 后）：带 pinned 端口 54321 → FORWARD_FAILED 失败
    await advanceAndFlush(nextDelayMs(1));
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(connectMock.mock.calls[1][0].state.tunnel.localPort).toBe(54321);

    // 第 2 次尝试（2000ms 后）：FORWARD_FAILED 与 pin 端口直接相关 → pin 清除，回到配置值 0
    await advanceAndFlush(nextDelayMs(2));
    expect(connectMock).toHaveBeenCalledTimes(3);
    expect(connectMock.mock.calls[2][0].state.tunnel.localPort).toBe(0);

    // 重试循环继续推进（第 3 次尝试已排程）
    expect(allText(tree.toJSON())).toContain('第 3/8 次');
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('T-SILENT pinned 尝试以 SSH_UNREACHABLE 失败：下一次自动重试仍携带同一 pinned 端口（保留 pin，短时断网后保持静默）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    // 所有自动重连尝试都以 SSH_UNREACHABLE 失败（主机不可达/超时——与 pin 端口无关）
    connectMock.mockResolvedValue(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));

    // 第 1 次尝试（1000ms 后）：带 pin=54321 → SSH_UNREACHABLE 失败
    await advanceAndFlush(nextDelayMs(1));
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(connectMock.mock.calls[1][0].state.tunnel.localPort).toBe(54321);

    // 第 2 次尝试（2000ms 后）：SSH_UNREACHABLE 不清 pin——仍携带 54321。
    // 若实现对这类失败误清 pin，此次调用将收到 localPort=0 → 端口变化 → URL 变化 →
    // 整页刷新，直接违背「短暂断网恢复后静默重连」的核心诉求（审查项 D1 的反向回归）。
    await advanceAndFlush(nextDelayMs(2));
    expect(connectMock).toHaveBeenCalledTimes(3);
    expect(connectMock.mock.calls[2][0].state.tunnel.localPort).toBe(54321);

    // 重试循环继续推进（第 3 次尝试已排程），UI 仍处于自动重连状态
    expect(allText(tree.toJSON())).toContain(`第 3/${MAX_AUTO_ATTEMPTS} 次`);
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('T-MANUAL-DEADPORT 手动重连 FORWARD_FAILED 失败后清 pin：第二次手动重连由系统分配新端口（打破死端口循环，审查项 D1）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);
    // 首次成功 → pin=54321

    // 先用 SSH_UNREACHABLE（与 pin 无关，保留 pin）耗尽自动重连 → 耗尽后手动「重连」
    // 入口可见且持续可见（foregroundPrompt 置真，不随手动失败消失）——即 D1 场景：
    // 用户面对的正是这个可以反复点击的重连按钮。
    connectMock.mockResolvedValue(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    for (let attempt = 1; attempt <= MAX_AUTO_ATTEMPTS; attempt++) {
      await advanceAndFlush(nextDelayMs(attempt));
    }
    expect(connectMock).toHaveBeenCalledTimes(1 + MAX_AUTO_ATTEMPTS);
    // 整个自动重试循环中 SSH_UNREACHABLE 不清 pin：最后一次尝试仍携带 54321
    expect(connectMock.mock.calls[connectMock.mock.calls.length - 1][0].state.tunnel.localPort).toBe(54321);

    const reconnectButtons = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtons.length).toBeGreaterThanOrEqual(1);

    // 切换为「死端口」mock：携带非 0 localPort（复用 pin）→ FORWARD_FAILED（本机端口被占用）；
    // localPort===0（系统重新分配）→ 成功返回新端口 54322
    connectMock.mockImplementation(async (args) => {
      if (args.state.tunnel.localPort !== 0) {
        return failureResult('FORWARD_FAILED', '端口转发失败：本地端口已被其他进程占用');
      }
      return successResult(54322);
    });

    // 第一次手动重连：带死端口 54321 → FORWARD_FAILED 失败 → 必须清 pin
    await act(async () => {
      reconnectButtons[0].props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(1 + MAX_AUTO_ATTEMPTS + 1);
    expect(connectMock.mock.calls[connectMock.mock.calls.length - 1][0].state.tunnel.localPort).toBe(54321);
    // 失败信息可见；重连入口仍可见（耗尽态 foregroundPrompt 保持）→ 用户可再次点击
    expect(allText(tree.toJSON())).toContain('端口转发失败');
    const reconnectButtonsAfterFail = tree.root.findAllByProps({ testID: 'reconnect-button' });
    expect(reconnectButtonsAfterFail.length).toBeGreaterThanOrEqual(1);

    // 第二次手动重连：pin 已清除 → 携带配置值 0 → 系统分配新端口 54322 → 成功。
    // 修复前（失败不清 pin）：此次调用仍带 54321 → 再次 FORWARD_FAILED → 死端口循环，
    // 用户唯一出口是断开/返回/设置页。
    await act(async () => {
      reconnectButtonsAfterFail[0].props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(1 + MAX_AUTO_ATTEMPTS + 2);
    expect(connectMock.mock.calls[connectMock.mock.calls.length - 1][0].state.tunnel.localPort).toBe(0);

    // 恢复：无自动重连通知、无转发失败信息；页面以新端口构建（URL 变化自然导航）
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    expect(allText(tree.toJSON())).not.toContain('端口转发失败');
    const webview = findWebview(tree);
    expect(webview).toBeDefined();
    expect((webview!.props as any).source.uri).toBe(buildTunnelUrl(54322));
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('T-MANUAL-TRANSIENT 手动重连以 SSH_UNREACHABLE 失败：pin 保留，下次手动重连仍携带同一端口', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);
    // 所有重连尝试都以 SSH_UNREACHABLE 失败（与 pin 端口无关）
    connectMock.mockResolvedValue(failureResult('SSH_UNREACHABLE', 'SSH 不可达：请检查主机、端口与网络'));

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn).toBeDefined();

    // 第一次手动重连：带 pin=54321 → SSH_UNREACHABLE 失败 → pin 必须保留
    await act(async () => {
      reconnectBtn.props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(connectMock.mock.calls[1][0].state.tunnel.localPort).toBe(54321);
    expect(allText(tree.toJSON())).toContain('SSH 不可达');

    // 手动失败后重连入口暂不可见（autoRetry 被取消、foregroundPrompt 未置真）——
    // 模拟原生侧再次投递 ERROR 事件（3s 抑制窗口过期后）使手动重连入口重新出现。
    await advanceAndFlush(3100);
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    const reconnectBtn2 = tree.root.findAllByProps({ testID: 'reconnect-button' })[0];
    expect(reconnectBtn2).toBeDefined();

    // 第二次手动重连：SSH_UNREACHABLE 失败不清 pin → 仍携带 54321
    await act(async () => {
      reconnectBtn2.props.onPress();
      await flushMicrotasks();
    });
    expect(connectMock).toHaveBeenCalledTimes(3);
    expect(connectMock.mock.calls[2][0].state.tunnel.localPort).toBe(54321);
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('C4 用户断开后 pin 清除：再次从连接页连接时 connect 收到配置值 0（不是旧成功端口）', async () => {
    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock).toHaveBeenCalledTimes(1);

    // 用户点「断开」→ 回连接页，隧道停止
    await pressButton(tree, 'status-disconnect');
    expect(stopTunnelMock).toHaveBeenCalled();
    expect(tree.root.findAllByProps({ testID: 'webview' }).length).toBe(0);

    // 再次连接：配置 localPort=0 → connect 必须收到 0，而非旧 success 端口 54321
    connectMock.mockResolvedValue(successResult(54321));
    await pressButton(tree, 'connect-button');
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(connectMock.mock.calls[1][0].state.tunnel.localPort).toBe(0);

    // 连接成功回到 browse（重挂载属首连语义，不在本契约内）
    expect(tree.root.findAllByProps({ testID: 'webview' }).length).toBeGreaterThanOrEqual(1);
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('C5 配置固定端口（localPort=8888）：connect 始终收到配置端口，不被 pin 覆盖', async () => {
    storageMock.__mockStore.tunnel.localPort = 8888;
    connectMock.mockResolvedValue(successResult(8888));

    const tree = await mountApp();
    await connectToBrowse(tree);
    // 首连：connect 收到配置端口 8888
    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(connectMock.mock.calls[0][0].state.tunnel.localPort).toBe(8888);
    expect((findWebview(tree)!.props as any).source.uri).toBe(buildTunnelUrl(8888));

    // 自动重连：仍必须收到配置端口 8888
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await advanceAndFlush(nextDelayMs(1));
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(connectMock.mock.calls[1][0].state.tunnel.localPort).toBe(8888);
    tree.unmount();
  });

  it('C5-b 配置固定端口时即使 status.localPort 与配置不同，connect 也不被 pin（status 端口）覆盖', async () => {
    // 配置 localPort=8888；首次成功却上报 status.localPort=7777（合法的 ConnectResult）。
    // 若实现把「上次成功的 status.localPort」当 pin 并无条件覆盖配置，重试将收到 7777——本断言捕获该缺陷。
    storageMock.__mockStore.tunnel.localPort = 8888;
    connectMock.mockResolvedValue(successResult(7777));

    const tree = await mountApp();
    await connectToBrowse(tree);
    expect(connectMock.mock.calls[0][0].state.tunnel.localPort).toBe(8888);

    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await advanceAndFlush(nextDelayMs(1));
    expect(connectMock).toHaveBeenCalledTimes(2);
    // 配置优先：connect 永远收到 8888，而非 status 里的 7777
    expect(connectMock.mock.calls[1][0].state.tunnel.localPort).toBe(8888);
    tree.unmount();
  });

  // ─────────────────────────────────────────────────────────────────────────
  it('C6 直连模式：无隧道 pin 副作用，URL/status 行为不变', async () => {
    storageMock.__mockStore.tunnel.enabled = false;
    storageMock.__mockStore.tunnel.localPort = 0; // 配置值
    connectMock.mockResolvedValue({ ok: true, mode: 'direct', warnings: [] });

    const tree = await mountApp();
    await connectToBrowse(tree);

    // connect 收到配置端口（无 pin 注入）
    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(connectMock.mock.calls[0][0].state.tunnel.localPort).toBe(0);

    // URL = 直连 URL，且隧道专属文案（本地端口）不出现
    const webview = findWebview(tree);
    expect(webview).toBeDefined();
    expect((webview!.props as any).source.uri).toBe(buildDirectUrl('example.com', 3080));
    expect(allText(tree.toJSON())).not.toContain('本地端口');

    // 即便收到隧道错误事件（直连模式本不应出现），也不得排程自动重连或产生 pin 副作用
    emitTunnelStatus(errorStatus('SSH_UNREACHABLE'));
    await advanceAndFlush(120000);
    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(allText(tree.toJSON())).not.toContain('自动重连中');
    // URL/status 行为不变
    expect((findWebview(tree)!.props as any).source.uri).toBe(buildDirectUrl('example.com', 3080));
    tree.unmount();
  });
});