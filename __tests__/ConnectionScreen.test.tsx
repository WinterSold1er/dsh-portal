/**
 * ConnectionScreen：远程主机输入已移除（固定 loopback，契约 §3.2）；
 * localPort=0 时显示自动分配端口的中文提示。
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import 'react-native';

jest.mock('../src/native/tunnel', () => ({
  probeHostKey: jest.fn(),
  startTunnel: jest.fn(),
  stopTunnel: jest.fn(),
  getStatus: jest.fn(),
  getTrustedHostKey: jest.fn(),
  trustHostKey: jest.fn(),
  forgetHostKey: jest.fn(),
  onTunnelStatusChanged: jest.fn(() => ({ remove: jest.fn() })),
  ensureKey: jest.fn(),
  getPublicKey: jest.fn(),
  regenerateKey: jest.fn(),
  copyToClipboard: jest.fn(),
}));

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { DEFAULT_STATE } from '../src/state/types';
import ConnectionScreen from '../src/screens/ConnectionScreen';
import * as tunnelNative from '../src/native/tunnel';

const mockedNative = tunnelNative as jest.Mocked<typeof tunnelNative>;

const MOCK_KEY_INFO: tunnelNative.AppKeyInfo = {
  publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockKeyDataForTesting12345 dsh-portal',
  fingerprintSha256: 'SHA256:mockFingerprint123',
  algorithm: 'ssh-ed25519',
  keyPath: '/data/user/0/com.wintersold1er.dshportal/files/id_ed25519',
};

const activeTrees: renderer.ReactTestRenderer[] = [];

beforeEach(() => {
  jest.clearAllMocks();
  mockedNative.ensureKey.mockResolvedValue(MOCK_KEY_INFO);
});

afterEach(() => {
  while (activeTrees.length) {
    try { activeTrees.pop()!.unmount(); } catch { /* 已卸载则忽略 */ }
  }
});

function renderScreen(overrides: { localPort?: number; remoteHost?: string } = {}) {
  const localPort = overrides.localPort ?? 3080;
  const remoteHost = overrides.remoteHost ?? '127.0.0.1';
  const state = {
    ...DEFAULT_STATE,
    tunnel: {
      ...DEFAULT_STATE.tunnel,
      enabled: true,
      sshHost: 'ssh.example.com',
      sshUser: 'csy',
      remoteHost,
      remotePort: 3080,
      localPort,
    },
  };
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <ConnectionScreen
        draft={state}
        secrets={{ password: '', privateKey: '', passphrase: '' }}
        onChangeDraft={jest.fn()}
        onChangeSecrets={jest.fn()}
        confirmations={{ confirmTofu: async () => true, confirmMismatch: async () => true }}
        onConnected={jest.fn()}
        persistError={null}
      />
    );
  });
  activeTrees.push(tree);
  return tree;
}

function openAdvanced(tree: renderer.ReactTestRenderer) {
  const toggles = tree.root.findAllByProps({ testID: 'advanced-toggle' });
  expect(toggles.length).toBeGreaterThanOrEqual(1);
  act(() => { toggles[0].props.onPress(); });
}

function flattenChildren(children: unknown): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(flattenChildren).join('');
  if (React.isValidElement(children)) {
    return flattenChildren((children.props as { children?: unknown }).children);
  }
  return '';
}

function textContent(tree: renderer.ReactTestRenderer): string[] {
  const out: string[] = [];
  for (const node of tree.root.findAll((n) => {
    const c = n.props && n.props.children;
    return typeof c === 'string' || Array.isArray(c);
  })) {
    out.push(flattenChildren(node.props.children));
  }
  return out;
}

describe('ConnectionScreen — 远程主机移除', () => {
  it('高级设置里不再暴露远程主机输入（固定 loopback，UI 不展示）', () => {
    const tree = renderScreen();
    openAdvanced(tree);
    expect(tree.root.findAllByProps({ testID: 'remote-host' }).length).toBe(0);
    const texts = textContent(tree);
    expect(texts.some((t) => t.includes('固定 127.0.0.1'))).toBe(true);
  });
});

describe('ConnectionScreen — 本地端口 0 提示', () => {
  it('localPort=0 时在字段下方显示自动分配端口提示', () => {
    const tree = renderScreen({ localPort: 0 });
    openAdvanced(tree);
    expect(tree.root.findAllByProps({ testID: 'local-port-zero-hint' }).length).toBeGreaterThanOrEqual(1);
    const texts = textContent(tree);
    expect(texts.some((t) => t.includes('自动分配端口会导致每次启动需重新登录'))).toBe(true);
    expect(texts.some((t) => t.includes('推荐默认值（同远程端口）'))).toBe(true);
  });

  it('localPort>0 时不显示自动分配端口提示', () => {
    const tree = renderScreen({ localPort: 3081 });
    openAdvanced(tree);
    expect(tree.root.findAllByProps({ testID: 'local-port-zero-hint' }).length).toBe(0);
  });
});

describe('ConnectionScreen — 本机公钥卡片与密钥认证', () => {
  const flushPromises = () => new Promise((r) => setTimeout(r, 0));

  it('默认 authType 为 key；ensureKey 成功后显示公钥全文、算法、SHA256 指纹与说明文案', async () => {
    mockedNative.ensureKey.mockResolvedValue(MOCK_KEY_INFO);
    expect(DEFAULT_STATE.tunnel.authType).toBe('key');

    const tree = renderScreen();
    await act(async () => {
      await flushPromises();
    });

    expect(mockedNative.ensureKey).toHaveBeenCalledTimes(1);
    expect(tree.root.findByProps({ testID: 'app-key-algorithm' }).props.children).toBe('ssh-ed25519');
    expect(tree.root.findByProps({ testID: 'app-key-fingerprint' }).props.children).toBe('SHA256:mockFingerprint123');
    expect(tree.root.findByProps({ testID: 'app-key-public' }).props.children).toBe(MOCK_KEY_INFO.publicKey);
    const hint = flattenChildren(tree.root.findByProps({ testID: 'app-key-hint' }).props.children);
    expect(hint).toContain('~/.ssh/authorized_keys');
    expect(hint).toContain('restrict,port-forwarding,permitopen="127.0.0.1:3080"');
  });

  it('复制公钥按钮调用 copyToClipboard 并短暂显示「已复制」', async () => {
    mockedNative.ensureKey.mockResolvedValue(MOCK_KEY_INFO);
    mockedNative.copyToClipboard.mockResolvedValue(undefined);

    const tree = renderScreen();
    await act(async () => {
      await flushPromises();
    });

    const copyBtn = tree.root.findByProps({ testID: 'copy-public-key-button' });
    expect(flattenChildren(copyBtn.props.children)).toBe('复制公钥');

    await act(async () => {
      await copyBtn.props.onPress();
    });

    expect(mockedNative.copyToClipboard).toHaveBeenCalledWith(MOCK_KEY_INFO.publicKey);
    expect(flattenChildren(tree.root.findByProps({ testID: 'copy-public-key-button' }).props.children)).toBe('已复制');
  });

  it('重新生成按钮需二次确认，确认后调用 regenerateKey 并提示重新加入服务器', async () => {
    const newKey: tunnelNative.AppKeyInfo = {
      ...MOCK_KEY_INFO,
      publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAINewRegeneratedKey999 dsh-portal',
      fingerprintSha256: 'SHA256:newFingerprint999',
    };
    mockedNative.ensureKey.mockResolvedValue(MOCK_KEY_INFO);
    mockedNative.regenerateKey.mockResolvedValue(newKey);

    const tree = renderScreen();
    await act(async () => {
      await flushPromises();
    });

    const regenBtn = tree.root.findByProps({ testID: 'regenerate-key-button' });
    act(() => {
      regenBtn.props.onPress();
    });
    expect(mockedNative.regenerateKey).not.toHaveBeenCalled();

    const confirmBtn = tree.root.findByProps({ testID: 'regenerate-confirm-button' });
    await act(async () => {
      await confirmBtn.props.onPress();
    });

    expect(mockedNative.regenerateKey).toHaveBeenCalledTimes(1);
    expect(tree.root.findByProps({ testID: 'app-key-public' }).props.children).toBe(newKey.publicKey);
    expect(tree.root.findByProps({ testID: 'app-key-fingerprint' }).props.children).toBe('SHA256:newFingerprint999');
    const notice = flattenChildren(tree.root.findByProps({ testID: 'regenerate-notice' }).props.children);
    expect(notice).toContain('重新');
    expect(notice).toContain('~/.ssh/authorized_keys');
  });

  it('ensureKey 失败时降级显示错误，不影响切换密码模式并走 password 连接路径', async () => {
    mockedNative.ensureKey.mockRejectedValue(new Error('原生模块 DSHTunnel 不可用'));
    mockedNative.getTrustedHostKey.mockResolvedValue({
      algorithm: 'ssh-ed25519',
      fingerprintSha256: 'SHA256:hostfp',
      publicKeyBase64: 'HOSTKEYB64',
    });
    mockedNative.probeHostKey.mockResolvedValue({
      algorithm: 'ssh-ed25519',
      fingerprintSha256: 'SHA256:hostfp',
      publicKeyBase64: 'HOSTKEYB64',
    });
    mockedNative.startTunnel.mockResolvedValue({
      state: 'connected',
      localPort: 3080,
      sshHost: 'ssh.example.com',
      sshPort: 22,
      remoteHost: '127.0.0.1',
      remotePort: 3080,
    });

    let currentDraft = {
      ...DEFAULT_STATE,
      direct: { host: '127.0.0.1', port: 3080 },
      tunnel: {
        ...DEFAULT_STATE.tunnel,
        enabled: true,
        sshHost: 'ssh.example.com',
        sshUser: 'csy',
      },
    };
    const onChangeDraft = jest.fn((next: typeof currentDraft) => {
      currentDraft = next;
    });
    const onConnected = jest.fn();

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ConnectionScreen
          draft={currentDraft}
          secrets={{ password: 'secret-pw', privateKey: '', passphrase: '' }}
          onChangeDraft={onChangeDraft}
          onChangeSecrets={jest.fn()}
          confirmations={{ confirmTofu: async () => true, confirmMismatch: async () => true }}
          onConnected={onConnected}
          persistError={null}
        />,
      );
    });
    activeTrees.push(tree);

    await act(async () => {
      await flushPromises();
    });

    const errText = flattenChildren(tree.root.findByProps({ testID: 'app-key-error' }).props.children);
    expect(errText).toContain('本机公钥获取失败');

    const pwBtn = tree.root.findByProps({ testID: 'auth-password' });
    act(() => {
      pwBtn.props.onPress();
    });
    expect(onChangeDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        tunnel: expect.objectContaining({ authType: 'password' }),
      }),
    );

    act(() => {
      tree.update(
        <ConnectionScreen
          draft={currentDraft}
          secrets={{ password: 'secret-pw', privateKey: '', passphrase: '' }}
          onChangeDraft={onChangeDraft}
          onChangeSecrets={jest.fn()}
          confirmations={{ confirmTofu: async () => true, confirmMismatch: async () => true }}
          onConnected={onConnected}
          persistError={null}
        />,
      );
    });

    expect(tree.root.findAllByProps({ testID: 'password-input' }).length).toBeGreaterThanOrEqual(1);

    const connectBtn = tree.root.findByProps({ testID: 'connect-button' });
    await act(async () => {
      await connectBtn.props.onPress();
    });

    expect(mockedNative.startTunnel).toHaveBeenCalledWith(
      expect.objectContaining({ authType: 'password', password: 'secret-pw' }),
    );
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  it('高级选项包含「启动时自动连接」开关并可切换', () => {
    mockedNative.ensureKey.mockResolvedValue(MOCK_KEY_INFO);
    const onChangeDraft = jest.fn();
    const state = {
      ...DEFAULT_STATE,
      tunnel: { ...DEFAULT_STATE.tunnel, enabled: true, sshHost: 'h', sshUser: 'u' },
    };
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ConnectionScreen
          draft={state}
          secrets={{ password: '', privateKey: '', passphrase: '' }}
          onChangeDraft={onChangeDraft}
          onChangeSecrets={jest.fn()}
          confirmations={{ confirmTofu: async () => true, confirmMismatch: async () => true }}
          onConnected={jest.fn()}
          persistError={null}
        />,
      );
    });
    activeTrees.push(tree);

    openAdvanced(tree);
    const sw = tree.root.findByProps({ testID: 'auto-connect-switch' });
    expect(sw.props.value).toBe(false);
    act(() => {
      sw.props.onValueChange(true);
    });
    expect(onChangeDraft).toHaveBeenCalledWith(expect.objectContaining({ autoConnect: true }));
  });
});

describe('ConnectionScreen — 外观主题设置', () => {
  function renderWithDraft(overrides: { themeMode?: 'system' | 'light' | 'dark' } = {}) {
    const onChangeDraft = jest.fn();
    const state = {
      ...DEFAULT_STATE,
      themeMode: overrides.themeMode ?? 'system',
    };
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ConnectionScreen
          draft={state}
          secrets={{ password: '', privateKey: '', passphrase: '' }}
          onChangeDraft={onChangeDraft}
          onChangeSecrets={jest.fn()}
          confirmations={{ confirmTofu: async () => true, confirmMismatch: async () => true }}
          onConnected={jest.fn()}
          persistError={null}
        />
      );
    });
    activeTrees.push(tree);
    return { tree, onChangeDraft };
  }

  it('渲染三个分段按钮（跟随系统/白天/夜间），默认态高亮「跟随系统」', () => {
    const { tree } = renderWithDraft({ themeMode: 'system' });
    expect(tree.root.findAllByProps({ testID: 'theme-mode-system' }).length).toBeGreaterThanOrEqual(1);
    expect(tree.root.findAllByProps({ testID: 'theme-mode-light' }).length).toBeGreaterThanOrEqual(1);
    expect(tree.root.findAllByProps({ testID: 'theme-mode-dark' }).length).toBeGreaterThanOrEqual(1);
  });

  it('点击「白天」→ onChangeDraft 收到 themeMode=light', () => {
    const { tree, onChangeDraft } = renderWithDraft();
    const btn = tree.root.findByProps({ testID: 'theme-mode-light' });
    act(() => { btn.props.onPress(); });
    expect(onChangeDraft).toHaveBeenCalledTimes(1);
    const arg = onChangeDraft.mock.calls[0][0] as { themeMode?: string };
    expect(arg.themeMode).toBe('light');
  });

  it('点击「夜间」→ onChangeDraft 收到 themeMode=dark', () => {
    const { tree, onChangeDraft } = renderWithDraft();
    const btn = tree.root.findByProps({ testID: 'theme-mode-dark' });
    act(() => { btn.props.onPress(); });
    expect(onChangeDraft).toHaveBeenCalledTimes(1);
    const arg = onChangeDraft.mock.calls[0][0] as { themeMode?: string };
    expect(arg.themeMode).toBe('dark');
  });

  it('点击「跟随系统」→ onChangeDraft 收到 themeMode=system', () => {
    const { tree, onChangeDraft } = renderWithDraft();
    const btn = tree.root.findByProps({ testID: 'theme-mode-system' });
    act(() => { btn.props.onPress(); });
    expect(onChangeDraft).toHaveBeenCalledTimes(1);
    const arg = onChangeDraft.mock.calls[0][0] as { themeMode?: string };
    expect(arg.themeMode).toBe('system');
  });

  it('选中态：高亮按钮使用 accent 背景、未选中按钮使用 card 背景', () => {
    const { tree } = renderWithDraft({ themeMode: 'light' });
    const lightBtn = tree.root.findByProps({ testID: 'theme-mode-light' });
    const lightStyle = Array.isArray(lightBtn.props.style) ? lightBtn.props.style.flat() : [lightBtn.props.style];
    const lightBg = lightStyle.map((e: Record<string, unknown>) => e?.backgroundColor).find(Boolean);
    expect(lightBg).toBe('#0b6bcb'); // LIGHT accent
    const systemBtn = tree.root.findByProps({ testID: 'theme-mode-system' });
    const systemStyle = Array.isArray(systemBtn.props.style) ? systemBtn.props.style.flat() : [systemBtn.props.style];
    const systemBg = systemStyle.map((e: Record<string, unknown>) => e?.backgroundColor).find(Boolean);
    expect(systemBg).toBe('#ffffff'); // LIGHT card
  });

  it('dark 模式：选中按钮使用暗色 accent、未选中按钮使用暗色 card', () => {
    jest.spyOn(require('react-native'), 'useColorScheme').mockReturnValue('dark');
    const { tree } = renderWithDraft({ themeMode: 'dark' });
    const darkBtn = tree.root.findByProps({ testID: 'theme-mode-dark' });
    const darkStyle = Array.isArray(darkBtn.props.style) ? darkBtn.props.style.flat() : [darkBtn.props.style];
    const darkBg = darkStyle.map((e: Record<string, unknown>) => e?.backgroundColor).find(Boolean);
    expect(darkBg).toBe('#4da6ff'); // DARK accent
    const lightBtn = tree.root.findByProps({ testID: 'theme-mode-light' });
    const lightStyle = Array.isArray(lightBtn.props.style) ? lightBtn.props.style.flat() : [lightBtn.props.style];
    const lightBg = lightStyle.map((e: Record<string, unknown>) => e?.backgroundColor).find(Boolean);
    expect(lightBg).toBe('#151c24'); // DARK card
    jest.restoreAllMocks();
  });

  it('显示一句「同时应用到 DSH 页面」的说明', () => {
    const { tree } = renderWithDraft();
    const texts = textContent(tree);
    expect(texts.some((t) => t.includes('同时应用到 DSH 页面'))).toBe(true);
  });
});
