/**
 * App 集成测试（深链链路）：mock ../src/native/notifications 包装层 +
 * 原生 tunnel/storage/secrets + react-native-webview（与其他 App 测试一致），
 * 通过受控 Linking.getInitialURL / addEventListener 模拟 RN 0.76 Android 行为：
 * - 冷启动 ACTION_VIEW（initial URL）→ 连接页记录会话目标 → 直连后浏览页
 *   WebView 预注入会话选择脚本（localStorage dsh.sessions.current）；
 * - 已运行 url 事件（singleTask onNewIntent）→ 设置目标（浏览页立即应用）；
 * - 非法深链 / Linking API 异常（同步抛错、reject、无 remove）→ 静默忽略不崩；
 * - 卸载移除 url 监听订阅（无泄漏）。
 *
 * testID 计数过滤宿主节点；卸载必须包在 act 内（否则 effect 清理不执行）。
 */
import { jest, describe, it, beforeEach, afterEach, expect } from '@jest/globals';
import 'react-native';

// react-native-webview 以 ESM 发布且 jest 默认不转换 node_modules，替换为轻量 stub。
// 用 forwardRef + imperative handle（与 BrowseScreen.test.tsx 同构）：BrowseScreen
// 会给 WebView 传 ref，普通函数组件会触发 "Function components cannot be given refs" 警告。
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const ForwardRef = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    React.useImperativeHandle(ref, () => ({
      reload: jest.fn(),
      goBack: jest.fn(),
      goForward: jest.fn(),
      injectJavaScript: jest.fn(),
      postMessage: jest.fn(),
      stopLoading: jest.fn(),
      requestFocus: jest.fn(),
      clearFormData: jest.fn(),
      clearCache: jest.fn(),
      clearHistory: jest.fn(),
    }));
    return React.createElement(View, props, null);
  });
  return {
    __esModule: true,
    WebView: ForwardRef,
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
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockDeepLinkTest dsh-portal',
    fingerprintSha256: 'SHA256:mockDeepLink',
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
import { Linking } from 'react-native';
import App from '../App';

const mockedLinking = Linking as unknown as {
  getInitialURL: jest.Mock<() => Promise<string | null | undefined>>;
  // 返回类型用 unknown：测试需模拟「返回无 remove 的对象」等防御场景
  addEventListener: jest.Mock<
    (type: string, handler: (event: { url?: string | null }) => void) => unknown
  >;
};

/** 捕获的 'url' 事件处理器与订阅对象（供事件注入与卸载断言）。 */
let urlHandlers: Array<(event: { url?: string | null }) => void> = [];
let linkSubscriptions: Array<{ remove: jest.Mock }> = [];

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

/** 浏览页 WebView 宿主节点（过滤组合组件，只取宿主 View）。 */
function webviewHost(tree: renderer.ReactTestRenderer): renderer.ReactTestInstance {
  const hosts = tree.root
    .findAllByProps({ testID: 'webview' })
    .filter((n) => typeof n.type === 'string');
  if (hosts.length === 0) throw new Error('未找到 webview 宿主节点');
  return hosts[0];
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

/** 直连模式连接：填写服务器地址 → 点击连接 → 进入浏览页。 */
async function connectDirect(tree: renderer.ReactTestRenderer): Promise<void> {
  const hostInputs = tree.root.findAllByProps({ testID: 'server-host' });
  const hostInput = hostInputs.find((n) => typeof n.props.onChangeText === 'function');
  if (!hostInput) throw new Error('未找到 server-host 输入框');
  act(() => {
    (hostInput.props as { onChangeText: (text: string) => void }).onChangeText('127.0.0.1');
  });
  await act(async () => {
    await flushMicrotasks();
  });
  pressNode(tree, 'connect-button');
  await act(async () => {
    await flushMicrotasks();
  });
  // 连接链路含多层 promise/状态更新，再冲刷一次确保进入浏览页
  await act(async () => {
    await flushMicrotasks();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  urlHandlers = [];
  linkSubscriptions = [];
  // 受控 Linking：冷启动默认无 URL；addEventListener 捕获处理器与订阅。
  mockedLinking.getInitialURL.mockReset();
  mockedLinking.getInitialURL.mockResolvedValue(undefined);
  mockedLinking.addEventListener.mockReset();
  mockedLinking.addEventListener.mockImplementation(
    (_type: string, handler: (event: { url?: string | null }) => void) => {
      urlHandlers.push(handler);
      const sub = { remove: jest.fn() };
      linkSubscriptions.push(sub);
      return sub;
    },
  );
});

afterEach(() => {
  jest.clearAllMocks();
  urlHandlers = [];
  linkSubscriptions = [];
});

describe('App — dshportal://session 深链', () => {
  it('冷启动深链：连接页显示待处理提示；直连后浏览页 WebView 预注入会话选择脚本', async () => {
    mockedLinking.getInitialURL.mockResolvedValue('dshportal://session/session-abc');
    const tree = await mountApp();
    expect(mockedLinking.getInitialURL).toHaveBeenCalled();
    expect(hostCount(tree, 'pending-session-hint')).toBe(1);
    expect(allText(tree)).toContain('已记录要打开的对话');
    expect(allText(tree)).toContain('session-abc');

    await connectDirect(tree);
    // 到达浏览页：WebView 预注入脚本含 localStorage 会话选择（值为 JSON 字符串字面量）
    expect(hostCount(tree, 'webview')).toBeGreaterThanOrEqual(1);
    const script = (webviewHost(tree).props as Record<string, unknown>)
      .injectedJavaScriptBeforeContentLoaded as string;
    expect(script).toContain('dsh.sessions.current');
    expect(script).toContain(JSON.stringify(JSON.stringify({ sessionId: 'session-abc' })));
    // 目标已被浏览页消费：待处理提示消失（连接页不再显示）
    expect(hostCount(tree, 'pending-session-hint')).toBe(0);
    unmountTree(tree);
  });

  it('运行中 url 事件：连接页记录目标；已处于浏览页时立即应用（WebView 重挂载注入）', async () => {
    const tree = await mountApp();
    // 无深链先直连进入浏览页
    await connectDirect(tree);
    expect(hostCount(tree, 'webview')).toBeGreaterThanOrEqual(1);
    const webViewBefore = webviewHost(tree);

    // 已运行时收到深链（singleTask onNewIntent → 'url' 事件）
    act(() => {
      for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-xyz' });
    });
    await act(async () => {
      await flushMicrotasks();
    });

    const webViewAfter = webviewHost(tree);
    expect(webViewAfter).not.toBe(webViewBefore); // 重挂载应用新目标
    const script = (webViewAfter.props as Record<string, unknown>)
      .injectedJavaScriptBeforeContentLoaded as string;
    expect(script).toContain('dsh.sessions.current');
    expect(script).toContain('session-xyz');
    unmountTree(tree);
  });

  it('运行中 url 事件（连接页）：仅记录目标，不强制连接', async () => {
    const tree = await mountApp();
    act(() => {
      for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-warm' });
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(hostCount(tree, 'pending-session-hint')).toBe(1);
    expect(allText(tree)).toContain('session-warm');
    // 仍停留在连接页（未自动连接）
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    expect(hostCount(tree, 'webview')).toBe(0);
    unmountTree(tree);
  });

  it('非法深链（错误 scheme/host、空 segment、多余 path、坏编码、非 URL）：忽略，无提示不崩', async () => {
    const badUrls = [
      'https://example.com/session/x',
      'dshportal://other/session-abc',
      'dshportal://session/',
      'dshportal://session/a/b',
      'dshportal://session/%zz',
      'not a url',
      '',
    ];
    for (const url of badUrls) {
      mockedLinking.getInitialURL.mockResolvedValue(url);
      const tree = await mountApp();
      expect(hostCount(tree, 'pending-session-hint')).toBe(0);
      // 既有连接页功能不受影响
      expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
      unmountTree(tree);
    }
  });

  it('运行中 url 事件为非法深链：不设置目标，不崩', async () => {
    const tree = await mountApp();
    act(() => {
      for (const handler of urlHandlers) handler({ url: 'https://evil.example.com/x' });
      for (const handler of urlHandlers) handler({});
      for (const handler of urlHandlers) handler({ url: null });
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(hostCount(tree, 'pending-session-hint')).toBe(0);
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    unmountTree(tree);
  });

  it('Linking API 异常均不崩：getInitialURL 同步抛错/reject、addEventListener 抛错/返回无 remove 对象', async () => {
    // 1) getInitialURL 同步抛错
    mockedLinking.getInitialURL.mockImplementation(() => {
      throw new Error('boom');
    });
    let tree = await mountApp();
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    unmountTree(tree);

    // 2) getInitialURL reject（promise 失败忽略）
    mockedLinking.getInitialURL.mockRejectedValue(new Error('boom'));
    tree = await mountApp();
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    unmountTree(tree);

    // 3) addEventListener 同步抛错
    mockedLinking.getInitialURL.mockResolvedValue(undefined);
    mockedLinking.addEventListener.mockImplementation(() => {
      throw new Error('boom');
    });
    tree = await mountApp();
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    unmountTree(tree);

    // 4) addEventListener 返回无 remove 的对象（清理跳过）
    mockedLinking.addEventListener.mockImplementation(() => ({}));
    tree = await mountApp();
    expect(hostCount(tree, 'connect-button')).toBeGreaterThanOrEqual(1);
    unmountTree(tree);
  });

  it('卸载时移除 url 监听订阅（无泄漏）', async () => {
    const tree = await mountApp();
    expect(urlHandlers.length).toBeGreaterThanOrEqual(1);
    const sub = linkSubscriptions[linkSubscriptions.length - 1];
    expect(sub.remove).not.toHaveBeenCalled();
    unmountTree(tree);
    expect(sub.remove).toHaveBeenCalled();
  });

  it('同一 URL 短时间双送达（初始 URL + url 事件 / 重复事件）：1000ms 窗口内去重，不双递增 requestId/二次 reload', async () => {
    const tree = await mountApp();
    await connectDirect(tree);
    const webViewBefore = webviewHost(tree);

    const nowSpy = jest.spyOn(Date, 'now');
    try {
      // 首次送达（t=1_000_000）：应用目标（重挂载注入）
      nowSpy.mockReturnValue(1_000_000);
      act(() => {
        for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-dup' });
      });
      await act(async () => {
        await flushMicrotasks();
      });
      const webViewFirst = webviewHost(tree);
      expect(webViewFirst).not.toBe(webViewBefore);
      const script1 = (webViewFirst.props as Record<string, unknown>)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(script1).toContain('session-dup');

      // 同一 URL 500ms 后再次送达（<1000ms 窗口）：忽略——不得二次重挂载/reload
      nowSpy.mockReturnValue(1_000_500);
      act(() => {
        for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-dup' });
      });
      await act(async () => {
        await flushMicrotasks();
      });
      expect(webviewHost(tree)).toBe(webViewFirst);
      expect(
        (webviewHost(tree).props as Record<string, unknown>)
          .injectedJavaScriptBeforeContentLoaded,
      ).toBe(script1);

      // 窗口外（>1000ms）用户真正重复点击同一 URL：仍正常处理（再次应用）
      nowSpy.mockReturnValue(1_002_000);
      act(() => {
        for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-dup' });
      });
      await act(async () => {
        await flushMicrotasks();
      });
      expect(webviewHost(tree)).not.toBe(webViewFirst);
    } finally {
      nowSpy.mockRestore();
    }
    unmountTree(tree);
  });

  it('窗口内不同 URL 送达：不被去重吞掉（逐次应用）', async () => {
    const tree = await mountApp();
    await connectDirect(tree);
    const nowSpy = jest.spyOn(Date, 'now');
    try {
      nowSpy.mockReturnValue(2_000_000);
      act(() => {
        for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-p' });
      });
      await act(async () => {
        await flushMicrotasks();
      });
      const webViewP = webviewHost(tree);
      // 100ms 后不同 URL：必须照常应用（去重只针对同一原始 URL）
      nowSpy.mockReturnValue(2_000_100);
      act(() => {
        for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-q' });
      });
      await act(async () => {
        await flushMicrotasks();
      });
      const webViewQ = webviewHost(tree);
      expect(webViewQ).not.toBe(webViewP);
      const scriptQ = (webViewQ.props as Record<string, unknown>)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptQ).toContain('session-q');
      expect(scriptQ).not.toContain('session-p');
    } finally {
      nowSpy.mockRestore();
    }
    unmountTree(tree);
  });

  it('冷启动双送达（getInitialURL 与 url 事件同值）：去重后目标仅应用一次，链路完整', async () => {
    // 冷启动：initial URL 与首个 url 事件携带同一深链（RN 0.76 Android 可能双送达）
    mockedLinking.getInitialURL.mockResolvedValue('dshportal://session/session-cold');
    const nowSpy = jest.spyOn(Date, 'now');
    try {
      nowSpy.mockReturnValue(3_000_000);
      const tree = await mountApp();
      // url 事件紧随其后同值送达（模拟双送达路径）
      act(() => {
        for (const handler of urlHandlers) handler({ url: 'dshportal://session/session-cold' });
      });
      await act(async () => {
        await flushMicrotasks();
      });
      // 连接页 pending 提示正常（短 id 完整显示，中性文案）
      expect(hostCount(tree, 'pending-session-hint')).toBe(1);
      expect(allText(tree)).toContain('（session-cold）');
      await connectDirect(tree);
      // 浏览页首帧即注入目标（LOW：不多余空载重挂载），提示被消费
      expect(hostCount(tree, 'webview')).toBeGreaterThanOrEqual(1);
      const script = (webviewHost(tree).props as Record<string, unknown>)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(script).toContain('dsh.sessions.current');
      expect(script).toContain(JSON.stringify(JSON.stringify({ sessionId: 'session-cold' })));
      expect(hostCount(tree, 'pending-session-hint')).toBe(0);
      unmountTree(tree);
    } finally {
      nowSpy.mockRestore();
    }
  });
});