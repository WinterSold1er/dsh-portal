import { jest, describe, it, beforeEach, expect } from '@jest/globals';

jest.mock('react-native', () => {
  const listeners: { name: string; cb: (data: unknown) => void }[] = [];
  class FakeEmitter {
    addListener(name: string, cb: (data: unknown) => void) {
      const l = { name, cb };
      listeners.push(l);
      return { remove: () => listeners.splice(listeners.indexOf(l), 1) };
    }
  }
  const DSHTunnel = {
    probeHostKey: jest.fn(),
    trustHostKey: jest.fn(),
    forgetHostKey: jest.fn(),
    getTrustedHostKey: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    getStatus: jest.fn(),
    saveState: jest.fn(),
    loadState: jest.fn(),
    setSecret: jest.fn(),
    getSecret: jest.fn(),
    deleteSecret: jest.fn(),
  };
  return { NativeModules: { DSHTunnel }, NativeEventEmitter: FakeEmitter, __capturedListeners: listeners };
});

interface MockFn {
  mock: { calls: unknown[][] };
  mockResolvedValue(value: unknown): MockFn;
  mockRejectedValue(reason: unknown): MockFn;
  mockResolvedValueOnce(value: unknown): MockFn;
  mockRejectedValueOnce(reason: unknown): MockFn;
  mockImplementation(fn: (...args: unknown[]) => unknown): MockFn;
}

interface MockTunnel {
  probeHostKey: MockFn;
  trustHostKey: MockFn;
  forgetHostKey: MockFn;
  getTrustedHostKey: MockFn;
  start: MockFn;
  stop: MockFn;
  getStatus: MockFn;
  saveState: MockFn;
  loadState: MockFn;
  setSecret: MockFn;
  getSecret: MockFn;
  deleteSecret: MockFn;
}



import { NativeModules } from 'react-native';
import { connect, ConnectConfirmations } from '../../src/lib/connect';
import { DEFAULT_STATE, PortalState } from '../../src/state/types';
import { Secrets, clearInMemorySecrets } from '../../src/state/secrets';
import { TunnelStatus } from '../../src/native/tunnel';


const mock = () => NativeModules.DSHTunnel as unknown as MockTunnel;

interface StartArgs {
  sshHost?: string;
  sshPort?: number;
  sshUser?: string;
  authType?: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  remoteHost?: string;
  remotePort?: number;
  localPort?: number;
  connectTimeoutMs?: number;
}

const HOST_KEY = {
  algorithm: 'sha256',
  fingerprintSha256: 'SHA256:fingerprint-1',
  publicKeyBase64: 'public-key-1',
};

const STATUS: TunnelStatus = {
  state: 'connected',
  localPort: 3080,
  sshHost: '192.168.1.10',
  sshPort: 22,
  remoteHost: '127.0.0.1',
  remotePort: 3080,
};

const HEALTHY_STATE: PortalState = {
  ...DEFAULT_STATE,
  version: 1,
  direct: { host: '192.168.1.10', port: 3080 },
  tunnel: {
    enabled: true,
    sshHost: '',
    sshPort: 22,
    sshUser: 'csy',
    authType: 'password',
    remoteHost: '127.0.0.1',
    remotePort: 3080,
    localPort: 3080,
  },
  rememberSecrets: false,
  textZoom: 100,
};

const SECRETS: Secrets = { password: 'p4ssw0rd', privateKey: '', passphrase: '' };

const confirmYes: ConnectConfirmations = {
  confirmTofu: async () => true,
  confirmMismatch: async () => true,
};

const confirmNo: ConnectConfirmations = {
  confirmTofu: async () => false,
  confirmMismatch: async () => false,
};

beforeEach(() => {
  jest.clearAllMocks();
  clearInMemorySecrets();
  const m = mock();
  m.probeHostKey.mockResolvedValue(HOST_KEY);
  m.getTrustedHostKey.mockResolvedValue(null);
  m.trustHostKey.mockResolvedValue(undefined);
  m.forgetHostKey.mockResolvedValue(undefined);
  m.start.mockResolvedValue(STATUS);
  m.stop.mockResolvedValue({ ...STATUS, state: 'idle', localPort: null });
  m.getStatus.mockResolvedValue(STATUS);
  m.setSecret.mockResolvedValue(undefined);
  m.getSecret.mockResolvedValue(null);
  m.deleteSecret.mockResolvedValue(undefined);
  m.saveState.mockResolvedValue(undefined);
  m.loadState.mockResolvedValue(null);
});

describe('connect — 直连模式', () => {
  it('不走 SSH：probe/trust/start 均不调用，返回 mode direct', async () => {
    const state: PortalState = {
      ...HEALTHY_STATE,
      tunnel: { ...HEALTHY_STATE.tunnel, enabled: false },
    };
    const r = await connect({ state, secrets: { ...SECRETS } }, confirmNo);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.mode).toBe('direct');
    expect(mock().probeHostKey).not.toHaveBeenCalled();
    expect(mock().start).not.toHaveBeenCalled();
  });

  it('直连模式下秘密仍按策略保存（remember=false → 内存）', async () => {
    const state: PortalState = {
      ...HEALTHY_STATE,
      tunnel: { ...HEALTHY_STATE.tunnel, enabled: false },
      rememberSecrets: false,
    };
    const r = await connect({ state, secrets: { ...SECRETS } }, confirmNo);
    expect(r.ok).toBe(true);
    expect(mock().setSecret).not.toHaveBeenCalled();
    expect(mock().deleteSecret).toHaveBeenCalledWith('secret.ssh.password');
  });
});

describe('connect — 隧道模式 TOFU', () => {
  it('首次连接：弹窗确认后 trustHostKey + start 成功', async () => {
    mock().getTrustedHostKey.mockResolvedValue(null);
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmYes);
    expect(r.ok).toBe(true);
    if (r.ok && r.mode === 'tunnel') {
      expect(r.mode).toBe('tunnel');
      expect(r.tofuTrusted).toBe(true);
      expect(r.status.localPort).toBe(3080);
    }
    expect(mock().getTrustedHostKey).toHaveBeenCalledWith({ sshHost: '192.168.1.10', sshPort: 22 });
    expect(mock().trustHostKey).toHaveBeenCalledWith({
      sshHost: '192.168.1.10',
      sshPort: 22,
      algorithm: 'sha256',
      publicKeyBase64: 'public-key-1',
    });
    expect(mock().start).toHaveBeenCalledTimes(1);
    const startArgs = mock().start.mock.calls[0][0] as StartArgs;
    expect(startArgs.authType).toBe('password');
    expect(startArgs.password).toBe('p4ssw0rd');
    expect(startArgs.privateKey).toBeUndefined();
    expect(startArgs.passphrase).toBeUndefined();
  });

  it('首次连接：用户取消 → CANCELLED，不 trust、不 start', async () => {
    mock().getTrustedHostKey.mockResolvedValue(null);
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmNo);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('CANCELLED');
      expect(r.message).toContain('取消');
    }
    expect(mock().trustHostKey).not.toHaveBeenCalled();
    expect(mock().start).not.toHaveBeenCalled();
  });

  it('已信任且指纹一致：直接 start，不 trust、不弹窗', async () => {
    mock().getTrustedHostKey.mockResolvedValue(HOST_KEY);
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmNo);
    expect(r.ok).toBe(true);
    if (r.ok && r.mode === 'tunnel') expect(r.tofuTrusted).toBe(false);
    expect(mock().trustHostKey).not.toHaveBeenCalled();
    expect(mock().forgetHostKey).not.toHaveBeenCalled();
    expect(mock().start).toHaveBeenCalledTimes(1);
  });

  it('指纹不匹配 + 用户选择忘记重新信任：forget + trust + start', async () => {
    const stale = { ...HOST_KEY, publicKeyBase64: 'stale-key-999', fingerprintSha256: 'SHA256:stale' };
    mock().getTrustedHostKey.mockResolvedValue(stale);
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmYes);
    expect(r.ok).toBe(true);
    expect(mock().forgetHostKey).toHaveBeenCalledTimes(1);
    expect(mock().forgetHostKey).toHaveBeenCalledWith({ sshHost: '192.168.1.10', sshPort: 22 });
    expect(mock().trustHostKey).toHaveBeenCalledWith({
      sshHost: '192.168.1.10',
      sshPort: 22,
      algorithm: 'sha256',
      publicKeyBase64: 'public-key-1',
    });
    expect(mock().start).toHaveBeenCalledTimes(1);
  });

  it('指纹不匹配 + 用户取消：CANCELLED，不 forget、不 start', async () => {
    const stale = { ...HOST_KEY, publicKeyBase64: 'stale-key-999', fingerprintSha256: 'SHA256:stale' };
    mock().getTrustedHostKey.mockResolvedValue(stale);
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmNo);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('CANCELLED');
    expect(mock().forgetHostKey).not.toHaveBeenCalled();
    expect(mock().trustHostKey).not.toHaveBeenCalled();
    expect(mock().start).not.toHaveBeenCalled();
  });
});

describe('connect — 认证与错误处理', () => {
  it('AUTH_FAILED：start 拒绝，映射 code 与中文消息', async () => {
    mock().getTrustedHostKey.mockResolvedValue(HOST_KEY);
    mock().start.mockRejectedValue({ code: 'AUTH_FAILED', message: 'bad credentials' });
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmNo);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('AUTH_FAILED');
      expect(r.message).toContain('认证失败');
      expect(r.message).toContain('bad credentials');
    }
  });

  it('SSH_UNREACHABLE：probe 拒绝，映射 code', async () => {
    mock().probeHostKey.mockRejectedValue({ code: 'SSH_UNREACHABLE', message: 'timeout' });
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmYes);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('SSH_UNREACHABLE');
      expect(r.message).toContain('SSH 不可达');
    }
    expect(mock().start).not.toHaveBeenCalled();
  });

  it('start 返回非 connected 状态 → FORWARD_FAILED', async () => {
    mock().getTrustedHostKey.mockResolvedValue(HOST_KEY);
    mock().start.mockResolvedValue({ ...STATUS, state: 'error', localPort: null, errorCode: 'FORWARD_FAILED', errorMessage: 'port taken' });
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmNo);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('FORWARD_FAILED');
  });

  it('非法配置（无用户名）：INVALID_CONFIG，不探活', async () => {
    const state: PortalState = {
      ...HEALTHY_STATE,
      tunnel: { ...HEALTHY_STATE.tunnel, sshUser: '' },
    };
    const r = await connect({ state, secrets: { ...SECRETS } }, confirmYes);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_CONFIG');
    expect(mock().probeHostKey).not.toHaveBeenCalled();
  });

  it('认证密码缺失：INVALID_CONFIG', async () => {
    const state: PortalState = {
      ...HEALTHY_STATE,
      tunnel: { ...HEALTHY_STATE.tunnel, authType: 'password' },
    };
    const r = await connect({ state, secrets: { password: '', privateKey: '', passphrase: '' } }, confirmNo);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('INVALID_CONFIG');
    expect(mock().probeHostKey).not.toHaveBeenCalled();
  });

  it('密钥模式（App 托管密钥）：start 传 authType="key"，不传 privateKey / passphrase / password', async () => {
    const keyState: PortalState = {
      ...HEALTHY_STATE,
      tunnel: { ...HEALTHY_STATE.tunnel, authType: 'key' },
    };
    const r = await connect(
      { state: keyState, secrets: { password: 'should-not-leak', privateKey: 'KEY-TEXT', passphrase: 'PP' } },
      confirmYes,
    );
    expect(r.ok).toBe(true);
    const startArgs = mock().start.mock.calls[0][0] as StartArgs;
    expect(startArgs.authType).toBe('key');
    expect(startArgs.privateKey).toBeUndefined();
    expect(startArgs.passphrase).toBeUndefined();
    expect(startArgs.password).toBeUndefined();
    expect('privateKey' in startArgs).toBe(false);
    expect('passphrase' in startArgs).toBe(false);
  });

  it('记住秘密 → setSecret 写入原生存储', async () => {
    const state: PortalState = { ...HEALTHY_STATE, rememberSecrets: true };
    const r = await connect({ state, secrets: { ...SECRETS } }, confirmYes);
    expect(r.ok).toBe(true);
    expect(mock().setSecret).toHaveBeenCalledWith('secret.ssh.password', 'p4ssw0rd');
    expect(mock().getSecret).not.toHaveBeenCalled();
  });

  it('不记住 → deleteSecret 尽力清理 + 仅内存', async () => {
    const r = await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmYes);
    expect(r.ok).toBe(true);
    expect(mock().setSecret).not.toHaveBeenCalled();
    expect(mock().deleteSecret).toHaveBeenCalledWith('secret.ssh.password');
  });
});

describe('connect — 隧道模式空配置边界', () => {
  it('sshHost 留空：探活与 start 使用服务器地址', async () => {
    await connect({ state: HEALTHY_STATE, secrets: { ...SECRETS } }, confirmYes);
    expect(mock().probeHostKey).toHaveBeenCalledWith({ sshHost: '192.168.1.10', sshPort: 22 });
    expect((mock().start.mock.calls[0][0] as StartArgs).sshHost).toBe('192.168.1.10');
  });

  it('sshHost 显式指定：使用该主机而非服务器地址', async () => {
    const state: PortalState = {
      ...HEALTHY_STATE,
      tunnel: { ...HEALTHY_STATE.tunnel, sshHost: 'ssh.other.com' },
    };
    await connect({ state, secrets: { ...SECRETS } }, confirmYes);
    expect(mock().probeHostKey).toHaveBeenCalledWith({ sshHost: 'ssh.other.com', sshPort: 22 });
    expect((mock().start.mock.calls[0][0] as StartArgs).sshHost).toBe('ssh.other.com');
  });

  it('连接时强制远程主机为 loopback（state 中远程主机值被忽略，契约 §3.2）', async () => {
    const state: PortalState = {
      ...HEALTHY_STATE,
      tunnel: { ...HEALTHY_STATE.tunnel, remoteHost: '10.20.30.40' },
    };
    const r = await connect({ state, secrets: { ...SECRETS } }, confirmYes);
    expect(r.ok).toBe(true);
    const startArgs = mock().start.mock.calls[0][0] as StartArgs;
    expect(startArgs.remoteHost).toBe('127.0.0.1');
  });
});
