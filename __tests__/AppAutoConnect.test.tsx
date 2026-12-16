import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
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

jest.mock('../src/native/tunnel', () => ({
  __esModule: true,
  onTunnelStatusChanged: jest.fn(() => ({ remove: jest.fn() })),
  stopTunnel: jest.fn(async () => ({
    state: 'idle',
    localPort: null,
    sshHost: '',
    sshPort: 22,
    remoteHost: '127.0.0.1',
    remotePort: 3080,
  })),
  getTunnelStatus: jest.fn(async () => ({
    state: 'idle',
    localPort: null,
    sshHost: '',
    sshPort: 22,
    remoteHost: '127.0.0.1',
    remotePort: 3080,
  })),
  probeHostKey: jest.fn(),
  trustHostKey: jest.fn(),
  forgetHostKey: jest.fn(),
  getTrustedHostKey: jest.fn(),
  startTunnel: jest.fn(),
  ensureKey: jest.fn(async () => ({
    publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAutoConnectTest dsh-portal',
    fingerprintSha256: 'SHA256:autoConnectFp',
    algorithm: 'ssh-ed25519',
    keyPath: '/data/user/0/app/files/id_ed25519',
  })),
  getPublicKey: jest.fn(async () => null),
  regenerateKey: jest.fn(),
  copyToClipboard: jest.fn(async () => undefined),
  DSHTunnelMissingError: class DSHTunnelMissingError extends Error {},
}));

jest.mock('../src/state/storage', () => {
  const { DEFAULT_STATE } = jest.requireActual<typeof import('../src/state/types')>('../src/state/types');
  return {
    __esModule: true,
    loadPortalState: jest.fn(async () => ({ state: { ...DEFAULT_STATE }, error: null })),
    savePortalState: jest.fn(async () => undefined),
  };
});

jest.mock('../src/state/secrets', () => ({
  __esModule: true,
  EMPTY_SECRETS: { password: '', privateKey: '', passphrase: '' },
  loadSecrets: jest.fn(async () => ({
    secrets: { password: '', privateKey: '', passphrase: '' },
    warnings: [],
  })),
  saveSecrets: jest.fn(async () => []),
}));

jest.mock('../src/lib/connect', () => ({
  __esModule: true,
  connect: jest.fn(),
}));

import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import App from '../src/App';
import { DEFAULT_STATE, PortalState } from '../src/state/types';
import { loadPortalState } from '../src/state/storage';
import { connect } from '../src/lib/connect';

const loadPortalStateMock = loadPortalState as unknown as jest.MockedFunction<typeof loadPortalState>;
const connectMock = connect as unknown as jest.MockedFunction<typeof connect>;

const VALID_AUTO_STATE: PortalState = {
  ...DEFAULT_STATE,
  autoConnect: true,
  direct: { host: '127.0.0.1', port: 3080 },
  tunnel: {
    ...DEFAULT_STATE.tunnel,
    enabled: true,
    sshHost: 'ssh.example.com',
    sshPort: 22,
    sshUser: 'csy',
    authType: 'key',
    remoteHost: '127.0.0.1',
    remotePort: 3080,
    localPort: 3080,
  },
};

const CONNECTED_RESULT = {
  ok: true as const,
  mode: 'tunnel' as const,
  tofuTrusted: false,
  warnings: [],
  status: {
    state: 'connected' as const,
    localPort: 3080,
    sshHost: 'ssh.example.com',
    sshPort: 22,
    remoteHost: '127.0.0.1',
    remotePort: 3080,
  },
};

const flushPromises = () => new Promise((r) => setTimeout(r, 20));

let appStateHandler: ((next: AppStateStatus) => void) | null = null;
let addListenerSpy: jest.SpiedFunction<typeof AppState.addEventListener>;
const activeTrees: renderer.ReactTestRenderer[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  appStateHandler = null;
  addListenerSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    appStateHandler = handler;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});

afterEach(() => {
  while (activeTrees.length) {
    try {
      activeTrees.pop()!.unmount();
    } catch {
      /* 忽略 */
    }
  }
  addListenerSpy.mockRestore();
});

async function mountApp(): Promise<renderer.ReactTestRenderer> {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<App />);
  });
  activeTrees.push(tree);
  await act(async () => {
    await flushPromises();
  });
  return tree;
}

describe('App — autoConnect 启动时自动连接', () => {
  it('autoConnect=true 且隧道配置有效时自动连接一次并进入 BrowseScreen', async () => {
    loadPortalStateMock.mockResolvedValue({ state: VALID_AUTO_STATE, error: null });
    connectMock.mockResolvedValue(CONNECTED_RESULT);

    const tree = await mountApp();

    expect(connectMock).toHaveBeenCalledTimes(1);
    expect(tree.root.findAllByProps({ testID: 'connect-button' }).length).toBe(0);

    // 切到后台再回前台不应重复触发自动连接
    await act(async () => {
      appStateHandler?.('background');
      appStateHandler?.('active');
      await flushPromises();
    });
    expect(connectMock).toHaveBeenCalledTimes(1);
  });

  it('autoConnect=true 但配置无效时不自动连接', async () => {
    loadPortalStateMock.mockResolvedValue({
      state: {
        ...DEFAULT_STATE,
        autoConnect: true,
        tunnel: { ...DEFAULT_STATE.tunnel, enabled: true, sshHost: '', sshUser: '' },
      },
      error: null,
    });

    const tree = await mountApp();

    expect(connectMock).not.toHaveBeenCalled();
    expect(tree.root.findAllByProps({ testID: 'connect-button' }).length).toBeGreaterThanOrEqual(1);
  });

  it('autoConnect=false 时不自动连接', async () => {
    loadPortalStateMock.mockResolvedValue({
      state: { ...VALID_AUTO_STATE, autoConnect: false },
      error: null,
    });

    await mountApp();

    expect(connectMock).not.toHaveBeenCalled();
  });

  it('autoConnect 失败时不循环，显示错误且允许手动重试', async () => {
    loadPortalStateMock.mockResolvedValue({ state: VALID_AUTO_STATE, error: null });
    connectMock
      .mockResolvedValueOnce({ ok: false, code: 'SSH_UNREACHABLE', message: '无法连接 SSH 服务器' })
      .mockResolvedValueOnce(CONNECTED_RESULT);

    const tree = await mountApp();

    // 失败后只尝试了一次，停在连接页并展示错误
    expect(connectMock).toHaveBeenCalledTimes(1);
    const connectBtns = tree.root.findAllByProps({ testID: 'connect-button' });
    expect(connectBtns.length).toBeGreaterThanOrEqual(1);

    // 手动点击连接可重试并成功
    await act(async () => {
      await connectBtns[0].props.onPress();
    });
    expect(connectMock).toHaveBeenCalledTimes(2);
    expect(tree.root.findAllByProps({ testID: 'connect-button' }).length).toBe(0);
  });
});
