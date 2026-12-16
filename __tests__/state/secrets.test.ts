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
import { clearInMemorySecrets, loadSecrets, saveSecrets } from '../../src/state/secrets';


const mockTunnel = () => NativeModules.DSHTunnel as unknown as MockTunnel;

beforeEach(() => {
  jest.clearAllMocks();
  clearInMemorySecrets();
  mockTunnel().getSecret.mockResolvedValue(null);
  mockTunnel().setSecret.mockResolvedValue(undefined);
  mockTunnel().deleteSecret.mockResolvedValue(undefined);
});

describe('loadSecrets 策略', () => {
  it('remember=false：只读内存，不调用 getSecret', async () => {
    const r = await loadSecrets(false);
    expect(r.secrets).toEqual({ password: '', privateKey: '', passphrase: '' });
    expect(mockTunnel().getSecret).not.toHaveBeenCalled();
  });

  it('remember=true：从原生存储读取', async () => {
    mockTunnel().getSecret
      .mockResolvedValueOnce('pw-123')
      .mockResolvedValueOnce('key-456')
      .mockResolvedValueOnce('pp-789');
    const r = await loadSecrets(true);
    expect(r.secrets).toEqual({ password: 'pw-123', privateKey: 'key-456', passphrase: 'pp-789' });
    expect(mockTunnel().getSecret).toHaveBeenCalledTimes(3);
    expect(mockTunnel().getSecret).toHaveBeenCalledWith('secret.ssh.password');
    expect(mockTunnel().getSecret).toHaveBeenCalledWith('secret.ssh.privateKey');
    expect(mockTunnel().getSecret).toHaveBeenCalledWith('secret.ssh.passphrase');
  });

  it('remember=true：读取失败逐键降级为空 + 警告', async () => {
    mockTunnel().getSecret
      .mockRejectedValueOnce(new Error('keystore open failed'))
      .mockResolvedValueOnce('key-456')
      .mockResolvedValueOnce('pp-789');
    const r = await loadSecrets(true);
    expect(r.secrets.password).toBe('');
    expect(r.secrets.privateKey).toBe('key-456');
    expect(r.secrets.passphrase).toBe('pp-789');
    expect(r.warnings.length).toBe(1);
    expect(r.warnings[0]).toContain('secret.ssh.password');
  });

  it('remember=true + getSecret 一直 null → 空字符串', async () => {
    mockTunnel().getSecret.mockResolvedValue(null);
    const r = await loadSecrets(true);
    expect(r.secrets).toEqual({ password: '', privateKey: '', passphrase: '' });
    expect(r.warnings).toEqual([]);
  });
});

describe('saveSecrets 策略', () => {
  it('remember=true：写入原生存储，不删除', async () => {
    const warnings = await saveSecrets(true, {
      password: 'pw',
      privateKey: 'pk',
      passphrase: 'pp',
    });
    expect(warnings).toEqual([]);
    expect(mockTunnel().setSecret).toHaveBeenCalledTimes(3);
    expect(mockTunnel().setSecret).toHaveBeenCalledWith('secret.ssh.password', 'pw');
    expect(mockTunnel().setSecret).toHaveBeenCalledWith('secret.ssh.privateKey', 'pk');
    expect(mockTunnel().setSecret).toHaveBeenCalledWith('secret.ssh.passphrase', 'pp');
    expect(mockTunnel().deleteSecret).not.toHaveBeenCalled();
  });

  it('remember=true：保存失败收集警告', async () => {
    mockTunnel().setSecret.mockRejectedValue(new Error('disk full'));
    const warnings = await saveSecrets(true, {
      password: 'pw',
      privateKey: 'pk',
      passphrase: 'pp',
    });
    expect(warnings.length).toBe(3);
    expect(warnings[0]).toContain('secret.ssh.password');
  });

  it('remember=false：仅内存 + 尽力删除原生', async () => {
    const warnings = await saveSecrets(false, {
      password: 'pw-mem',
      privateKey: 'pk-mem',
      passphrase: 'pp-mem',
    });
    expect(warnings).toEqual([]);
    expect(mockTunnel().setSecret).not.toHaveBeenCalled();
    expect(mockTunnel().deleteSecret).toHaveBeenCalledTimes(3);
    expect(mockTunnel().deleteSecret).toHaveBeenCalledWith('secret.ssh.password');
    expect(mockTunnel().deleteSecret).toHaveBeenCalledWith('secret.ssh.privateKey');
    expect(mockTunnel().deleteSecret).toHaveBeenCalledWith('secret.ssh.passphrase');
    // 内存读取生效
    const r = await loadSecrets(false);
    expect(r.secrets).toEqual({ password: 'pw-mem', privateKey: 'pk-mem', passphrase: 'pp-mem' });
  });

  it('remember=false：删除失败只收集警告，不影响内存保存', async () => {
    mockTunnel().deleteSecret.mockRejectedValue(new Error('module gone'));
    const warnings = await saveSecrets(false, {
      password: 'pw', privateKey: 'pk', passphrase: 'pp',
    });
    expect(warnings.length).toBe(3);
    expect(warnings[0]).toContain('清理持久化秘密失败');
    const r = await loadSecrets(false);
    expect(r.secrets.password).toBe('pw');
  });

  it('remember=false 之后写入并再次读取：内存保持一致（会话内不丢失）', async () => {
    await saveSecrets(false, { password: 'a', privateKey: 'b', passphrase: 'c' });
    const r1 = await loadSecrets(false);
    expect(r1.secrets.password).toBe('a');
    await saveSecrets(false, { password: 'd', privateKey: 'e', passphrase: 'f' });
    const r2 = await loadSecrets(false);
    expect(r2.secrets).toEqual({ password: 'd', privateKey: 'e', passphrase: 'f' });
  });
});
