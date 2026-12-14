/**
 * notificationPermission 测试：
 * - 纯函数 shouldRequestNotificationPermission：API 32 不申请，API 33/34+ 申请。
 * - requestNotificationPermission：只在需要时调用 PermissionsAndroid.request；
 *   request 拒绝/抛错/返回 never_ask_again 时静默忽略、绝不抛出。
 * mock 边界仅限平台 API（react-native 的 PermissionsAndroid / Platform.Version）。
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';

// 平台边界 mock：只替换 PermissionsAndroid.request 与 Platform.Version。
const mockCalls: unknown[][] = [];
let mockRequestImpl: (...args: unknown[]) => Promise<unknown> = async () => 'granted';
let mockVersion: number | undefined;

jest.mock('react-native', () => ({
  PermissionsAndroid: {
    PERMISSIONS: { POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS' },
    request: (...args: unknown[]) => {
      mockCalls.push(args);
      return mockRequestImpl(...args);
    },
  },
  Platform: {
    get Version(): number | undefined {
      return mockVersion;
    },
  },
}));

// eslint-disable-next-line import/first
import {
  shouldRequestNotificationPermission,
  requestNotificationPermission,
} from '../../src/lib/notificationPermission';

describe('shouldRequestNotificationPermission（纯函数）', () => {
  it('API 32（Android 12）不申请', () => {
    expect(shouldRequestNotificationPermission(32)).toBe(false);
  });

  it('API 33（Android 13）申请', () => {
    expect(shouldRequestNotificationPermission(33)).toBe(true);
  });

  it('API 34（Android 14）申请', () => {
    expect(shouldRequestNotificationPermission(34)).toBe(true);
  });

  it('更高 API（37）与 undefined（iOS/未知）行为：37 申请、undefined 不申请', () => {
    expect(shouldRequestNotificationPermission(37)).toBe(true);
    expect(shouldRequestNotificationPermission(undefined)).toBe(false);
  });
});

describe('requestNotificationPermission（平台边界）', () => {
  beforeEach(() => {
    mockCalls.length = 0;
    mockRequestImpl = async () => 'granted';
  });

  it('API 32：不调用 PermissionsAndroid.request', async () => {
    mockVersion = 32;
    await requestNotificationPermission();
    expect(mockCalls).toHaveLength(0);
  });

  it('API 33：调用一次且权限名为 POST_NOTIFICATIONS', async () => {
    mockVersion = 33;
    await requestNotificationPermission();
    expect(mockCalls).toHaveLength(1);
    expect(mockCalls[0]).toEqual(['android.permission.POST_NOTIFICATIONS']);
  });

  it('API 34：调用一次', async () => {
    mockVersion = 34;
    await requestNotificationPermission();
    expect(mockCalls).toHaveLength(1);
    expect(mockCalls[0]).toEqual(['android.permission.POST_NOTIFICATIONS']);
  });

  it('Platform.Version 为 undefined（iOS）：不调用', async () => {
    mockVersion = undefined;
    await requestNotificationPermission();
    expect(mockCalls).toHaveLength(0);
  });

  it('request 被拒绝（Promise reject）：静默忽略，不抛出', async () => {
    mockVersion = 34;
    mockRequestImpl = async () => {
      throw new Error('native failure');
    };
    await expect(requestNotificationPermission()).resolves.toBeUndefined();
    expect(mockCalls).toHaveLength(1);
  });

  it('request 同步抛错：同样静默忽略，不抛出', async () => {
    mockVersion = 33;
    mockRequestImpl = (() => {
      throw new Error('sync throw');
    }) as unknown as (...args: unknown[]) => Promise<unknown>;
    await expect(requestNotificationPermission()).resolves.toBeUndefined();
  });

  it('request 返回 never_ask_again：视为已处理，不抛出、不重试', async () => {
    mockVersion = 34;
    mockRequestImpl = async () => 'never_ask_again';
    await expect(requestNotificationPermission()).resolves.toBeUndefined();
    expect(mockCalls).toHaveLength(1);
  });
});