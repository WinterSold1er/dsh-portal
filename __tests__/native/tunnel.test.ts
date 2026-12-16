import { jest, describe, it, beforeEach, afterEach, expect } from '@jest/globals';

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
    ensureKey: jest.fn(),
    getPublicKey: jest.fn(),
    regenerateKey: jest.fn(),
    copyToClipboard: jest.fn(),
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
  ensureKey: MockFn;
  getPublicKey: MockFn;
  regenerateKey: MockFn;
  copyToClipboard: MockFn;
}

import { NativeModules } from 'react-native';
import * as RNModule from 'react-native';



const mockTunnel = () => NativeModules.DSHTunnel as unknown as MockTunnel;

// 监听器捕获数组（jest.mock 工厂返回的模块属性）
const capturedListeners = (RNModule as unknown as {
  __capturedListeners: { name: string; cb: (data: unknown) => void }[];
}).__capturedListeners;
import {
  getDSHTunnel,
  DSHTunnelMissingError,
  probeHostKey,
  trustHostKey,
  forgetHostKey,
  getTrustedHostKey,
  startTunnel,
  stopTunnel,
  onTunnelStatusChanged,
} from '../../src/native/tunnel';

function setMockTunnel(value: unknown) {
  (NativeModules as unknown as { DSHTunnel: unknown }).DSHTunnel = value;
}

const originalModule = NativeModules.DSHTunnel;

describe('getDSHTunnel 缺失模块错误', () => {
  afterEach(() => setMockTunnel(originalModule));

  it('模块缺失时抛明确错误', () => {
    setMockTunnel(undefined);
    expect(() => getDSHTunnel()).toThrow(DSHTunnelMissingError);
    expect(() => getDSHTunnel()).toThrow(/DSHTunnel 不可用/);
  });

  it('模块存在但缺少方法时抛明确错误', () => {
    setMockTunnel({});
    expect(() => getDSHTunnel()).toThrow(/缺少方法 probeHostKey/);
  });
});

describe('wrapper：参数透传与事件订阅', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const t = mockTunnel();
    t.probeHostKey.mockResolvedValue({ algorithm: 'sha256', fingerprintSha256: 'SHA256:abc', publicKeyBase64: 'key123' });
    t.getTrustedHostKey.mockResolvedValue(null);
    t.start.mockResolvedValue({ state: 'connected', localPort: 3080, sshHost: 'h', sshPort: 22, remoteHost: '127.0.0.1', remotePort: 3080 });
    t.stop.mockResolvedValue({ state: 'idle', localPort: null, sshHost: 'h', sshPort: 22, remoteHost: '127.0.0.1', remotePort: 3080 });
    t.getStatus.mockResolvedValue({ state: 'idle', localPort: null, sshHost: 'h', sshPort: 22, remoteHost: '127.0.0.1', remotePort: 3080 });
    t.trustHostKey.mockResolvedValue(undefined);
    t.forgetHostKey.mockResolvedValue(undefined);
    t.saveState.mockResolvedValue(undefined);
    t.loadState.mockResolvedValue(null);
    t.setSecret.mockResolvedValue(undefined);
    t.getSecret.mockResolvedValue(null);
    t.deleteSecret.mockResolvedValue(undefined);
  });

  it('probeHostKey 透传参数', async () => {
    const key = await probeHostKey({ sshHost: 'h', sshPort: 22 });
    expect(mockTunnel().probeHostKey).toHaveBeenCalledWith({ sshHost: 'h', sshPort: 22 });
    expect(key.fingerprintSha256).toBe('SHA256:abc');
  });

  it('trustHostKey/forgetHostKey/getTrustedHostKey/start/stop 透传参数', async () => {
    await trustHostKey({ sshHost: 'h', sshPort: 22, algorithm: 'sha256', publicKeyBase64: 'key123' });
    await getTrustedHostKey({ sshHost: 'h', sshPort: 22 });
    await forgetHostKey({ sshHost: 'h', sshPort: 22 });
    const status = await startTunnel({
      sshHost: 'h', sshPort: 22, sshUser: 'u', authType: 'password', password: 'p',
      remoteHost: '127.0.0.1', remotePort: 3080, localPort: 0,
    });
    const stopped = await stopTunnel();
    expect(status.localPort).toBe(3080);
    expect(stopped.state).toBe('idle');
    expect(mockTunnel().trustHostKey).toHaveBeenCalledWith({
      sshHost: 'h', sshPort: 22, algorithm: 'sha256', publicKeyBase64: 'key123',
    });
    expect(mockTunnel().getTrustedHostKey).toHaveBeenCalledWith({ sshHost: 'h', sshPort: 22 });
    expect(mockTunnel().forgetHostKey).toHaveBeenCalledWith({ sshHost: 'h', sshPort: 22 });
    expect(mockTunnel().start).toHaveBeenCalledWith({
      sshHost: 'h', sshPort: 22, sshUser: 'u', authType: 'password', password: 'p',
      remoteHost: '127.0.0.1', remotePort: 3080, localPort: 0,
    });
    expect(mockTunnel().stop).toHaveBeenCalled();
  });

  it('onTunnelStatusChanged 订阅 DSHTunnelStatusChanged 并透传事件', () => {
    const cb = jest.fn();
    const sub = onTunnelStatusChanged(cb);
    const captured = capturedListeners;
    const listener = captured.find((l) => l.name === 'DSHTunnelStatusChanged');
    expect(listener).toBeDefined();
    listener?.cb({
      state: 'connected', localPort: 3081, sshHost: 'h', sshPort: 22, remoteHost: '127.0.0.1', remotePort: 3080,
    });
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ state: 'connected', localPort: 3081 }));
    sub.remove();
    expect(capturedListeners.some((l) => l.name === 'DSHTunnelStatusChanged')).toBe(false);
  });

  it('ensureKey / getPublicKey / regenerateKey / copyToClipboard 透传原生模块', async () => {
    const { ensureKey, getPublicKey, regenerateKey, copyToClipboard } = require('../../src/native/tunnel');
    const info = {
      publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITest dsh-portal',
      fingerprintSha256: 'SHA256:testfp',
      algorithm: 'ssh-ed25519',
      keyPath: '/data/user/0/app/files/id_ed25519',
    };
    mockTunnel().ensureKey.mockResolvedValue(info);
    mockTunnel().getPublicKey.mockResolvedValue(info.publicKey);
    mockTunnel().regenerateKey.mockResolvedValue({ ...info, fingerprintSha256: 'SHA256:newfp' });
    mockTunnel().copyToClipboard.mockResolvedValue(undefined);

    await expect(ensureKey()).resolves.toEqual(info);
    await expect(getPublicKey()).resolves.toBe(info.publicKey);
    await expect(regenerateKey()).resolves.toEqual({ ...info, fingerprintSha256: 'SHA256:newfp' });
    await expect(copyToClipboard(info.publicKey)).resolves.toBeUndefined();
    expect(mockTunnel().copyToClipboard).toHaveBeenCalledWith(info.publicKey);
  });
});
