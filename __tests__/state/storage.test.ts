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
import { loadPortalState, savePortalState } from '../../src/state/storage';
import { DEFAULT_STATE, PortalState } from '../../src/state/types';


const mock = () => NativeModules.DSHTunnel as unknown as MockTunnel;

beforeEach(() => {
  jest.clearAllMocks();
  mock().saveState.mockResolvedValue(undefined);
  mock().loadState.mockResolvedValue(null);
});

describe('loadPortalState', () => {
  it('存储为空 → 默认值，无错误', async () => {
    mock().loadState.mockResolvedValue(null);
    const r = await loadPortalState();
    expect(r.error).toBeNull();
    expect(r.state).toEqual(DEFAULT_STATE);
  });

  it('合法 JSON → 归一化后的状态', async () => {
    const state: PortalState = {
      ...DEFAULT_STATE,
      direct: { host: 'dsh.example.com', port: 8080 },
      rememberSecrets: true,
    };
    mock().loadState.mockResolvedValue(JSON.stringify(state));
    const r = await loadPortalState();
    expect(r.error).toBeNull();
    expect(r.state.direct.host).toBe('dsh.example.com');
    expect(r.state.rememberSecrets).toBe(true);
  });

  it('损坏 JSON → 默认值 + 错误信息（不抛出）', async () => {
    mock().loadState.mockResolvedValue('{{{not json');
    const r = await loadPortalState();
    expect(r.state).toEqual(DEFAULT_STATE);
    expect(r.error).toBeTruthy();
  });

  it('非 JSON 但版本不符 → 默认值', async () => {
    mock().loadState.mockResolvedValue(JSON.stringify({ version: 99, direct: { host: 'x' } }));
    const r = await loadPortalState();
    expect(r.error).toBeNull();
    expect(r.state).toEqual(DEFAULT_STATE);
  });

  it('负载异常（原生抛错）→ 默认值 + 错误信息', async () => {
    mock().loadState.mockRejectedValue(new Error('preference module unavailable'));
    const r = await loadPortalState();
    expect(r.state).toEqual(DEFAULT_STATE);
    expect(r.error).toContain('preference module unavailable');
  });
});

describe('savePortalState', () => {
  it('序列化为 JSON 写入', async () => {
    const state: PortalState = {
      ...DEFAULT_STATE,
      direct: { host: 'dsh.example.com', port: 3080 },
    };
    await savePortalState(state);
    expect(mock().saveState).toHaveBeenCalledWith(JSON.stringify(state));
  });

  it('saveState 拒绝 → 向外抛出（由调用方提示）', async () => {
    mock().saveState.mockRejectedValue(new Error('save failed'));
    await expect(savePortalState(DEFAULT_STATE)).rejects.toThrow('save failed');
  });
});
