/**
 * src/native/notifications.ts 包装层测试（mock react-native 的 NativeModules
 * 与 NativeEventEmitter，方式与 __tests__/native/tunnel.test.ts 一致）：
 * 缺模块/缺方法抛错、方法透传、getStoredNotifications 过滤无效 payload、
 * 事件订阅归一化并忽略非法 payload、remove 退订。
 */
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
  const DSHNotifications = {
    isListenerGranted: jest.fn(),
    openListenerSettings: jest.fn(),
    getNotifications: jest.fn(),
    clearNotifications: jest.fn(),
  };
  return {
    NativeModules: { DSHNotifications },
    NativeEventEmitter: FakeEmitter,
    __capturedListeners: listeners,
  };
});

interface MockFn {
  mock: { calls: unknown[][] };
  mockResolvedValue(value: unknown): MockFn;
  mockRejectedValue(reason: unknown): MockFn;
  mockImplementation(fn: (...args: unknown[]) => unknown): MockFn;
}

interface MockNativeNotifications {
  isListenerGranted: MockFn;
  openListenerSettings: MockFn;
  getNotifications: MockFn;
  clearNotifications: MockFn;
}

import { NativeModules } from 'react-native';
import * as RNModule from 'react-native';
import {
  DSHNotificationsMissingError,
  getDSHNotifications,
  hasNotificationModule,
  isNotificationListenerGranted,
  openNotificationListenerSettings,
  getStoredNotifications,
  clearStoredNotifications,
  onNotificationPosted,
} from '../../src/native/notifications';

const capturedListeners = (RNModule as unknown as {
  __capturedListeners: { name: string; cb: (data: unknown) => void }[];
}).__capturedListeners;

const mockModule = () =>
  NativeModules.DSHNotifications as unknown as MockNativeNotifications;

function setModule(value: unknown) {
  (NativeModules as unknown as { DSHNotifications: unknown }).DSHNotifications = value;
}

const originalModule = NativeModules.DSHNotifications;

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: '0|pkg|1',
    key: '0|pkg|1',
    packageName: 'com.wintersold1er.dshportal',
    channelId: 'dsh_events',
    notificationId: 1,
    postTime: 1000,
    receivedAt: 2000,
    title: 'DSH · 需要输入',
    text: '正文',
    bigText: '完整正文',
    structured: { v: 1, event: 'needs-input', session: 'session-x' },
    degradedReason: null,
    ...overrides,
  };
}

afterEach(() => setModule(originalModule));

describe('hasNotificationModule / getDSHNotifications', () => {
  it('模块完整 → 可用', () => {
    setModule({
      isListenerGranted: jest.fn(),
      openListenerSettings: jest.fn(),
      getNotifications: jest.fn(),
      clearNotifications: jest.fn(),
    });
    expect(hasNotificationModule()).toBe(true);
    expect(() => getDSHNotifications()).not.toThrow();
  });

  it('模块缺失 → hasNotificationModule=false；getDSHNotifications 抛明确错误', () => {
    setModule(undefined);
    expect(hasNotificationModule()).toBe(false);
    expect(() => getDSHNotifications()).toThrow(DSHNotificationsMissingError);
    expect(() => getDSHNotifications()).toThrow(/DSHNotifications 不可用/);
  });

  it('模块存在但缺方法 → hasNotificationModule=false；抛缺少方法错误', () => {
    setModule({ isListenerGranted: jest.fn() });
    expect(hasNotificationModule()).toBe(false);
    expect(() => getDSHNotifications()).toThrow(/缺少方法 openListenerSettings/);
  });

  it('hasNotificationModule 对异常输入不抛', () => {
    setModule('not-a-module');
    expect(hasNotificationModule()).toBe(false);
    setModule(null);
    expect(hasNotificationModule()).toBe(false);
  });
});

describe('方法透传', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setModule({
      isListenerGranted: jest.fn(),
      openListenerSettings: jest.fn(),
      getNotifications: jest.fn(),
      clearNotifications: jest.fn(),
    });
  });

  it('isNotificationListenerGranted 透传布尔结果', async () => {
    mockModule().isListenerGranted.mockResolvedValue(true);
    await expect(isNotificationListenerGranted()).resolves.toBe(true);
    mockModule().isListenerGranted.mockResolvedValue(false);
    await expect(isNotificationListenerGranted()).resolves.toBe(false);
  });

  it('openNotificationListenerSettings / clearStoredNotifications 透传', async () => {
    mockModule().openListenerSettings.mockResolvedValue(undefined);
    mockModule().clearNotifications.mockResolvedValue(undefined);
    await expect(openNotificationListenerSettings()).resolves.toBeUndefined();
    await expect(clearStoredNotifications()).resolves.toBeUndefined();
    expect(mockModule().openListenerSettings).toHaveBeenCalledTimes(1);
    expect(mockModule().clearNotifications).toHaveBeenCalledTimes(1);
  });

  it('getStoredNotifications 过滤/清洗无效项，保留合法项', async () => {
    mockModule().getNotifications.mockResolvedValue([
      validPayload(),
      { id: '' }, // 无效：空 id
      'garbage', // 无效：非对象
      validPayload({
        id: 'second',
        structured: { v: 1, event: 'turn-complete', turn: 5 },
      }),
    ]);
    const out = await getStoredNotifications();
    expect(out).toHaveLength(2);
    expect(out[0].id).toBe('0|pkg|1');
    expect(out[0].structured?.event).toBe('needs-input');
    expect(out[1].id).toBe('second');
    expect(out[1].structured?.turn).toBe('5'); // turn number 归一
  });

  it('getStoredNotifications 返回非数组 → 抛错（不假装空列表）', async () => {
    mockModule().getNotifications.mockResolvedValue({ not: 'array' });
    await expect(getStoredNotifications()).rejects.toThrow(/非法结果/);
  });

  it('getStoredNotifications 返回空数组 → 空列表', async () => {
    mockModule().getNotifications.mockResolvedValue([]);
    await expect(getStoredNotifications()).resolves.toEqual([]);
  });
});

describe('onNotificationPosted 事件订阅', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setModule({
      isListenerGranted: jest.fn(),
      openListenerSettings: jest.fn(),
      getNotifications: jest.fn(),
      clearNotifications: jest.fn(),
    });
    capturedListeners.length = 0;
  });

  // 模拟 emitter 投递：只回调当前注册表中的监听器（退订后查不到即不投递）。
  const deliver = (payload: unknown) => {
    const entry = capturedListeners.find((l) => l.name === 'DSHNotificationPosted');
    entry?.cb(payload);
  };

  it('订阅 DSHNotificationPosted：合法 payload 归一化后回调', () => {
    const cb = jest.fn();
    const sub = onNotificationPosted(cb);
    expect(capturedListeners.some((l) => l.name === 'DSHNotificationPosted')).toBe(true);
    deliver(validPayload());
    expect(cb).toHaveBeenCalledTimes(1);
    const record = cb.mock.calls[0][0] as { id: string; structured: { event: string } | null };
    expect(record.id).toBe('0|pkg|1');
    expect(record.structured?.event).toBe('needs-input');
    sub.remove();
  });

  it('非法 payload 静默丢弃，不回调', () => {
    const cb = jest.fn();
    const sub = onNotificationPosted(cb);
    deliver({ id: '' });
    deliver(null);
    deliver('string-payload');
    expect(cb).not.toHaveBeenCalled();
    sub.remove();
  });

  it('remove() 退订后不再投递回调', () => {
    const cb = jest.fn();
    const sub = onNotificationPosted(cb);
    expect(capturedListeners.some((l) => l.name === 'DSHNotificationPosted')).toBe(true);
    sub.remove();
    expect(capturedListeners.some((l) => l.name === 'DSHNotificationPosted')).toBe(false);
    // 退订后注册表中已无监听器：再投递也不会到达旧回调
    deliver(validPayload());
    expect(cb).not.toHaveBeenCalled();
  });

  it('模块缺失时订阅同步抛 DSHNotificationsMissingError', () => {
    setModule(undefined);
    expect(() => onNotificationPosted(jest.fn())).toThrow(DSHNotificationsMissingError);
  });
});