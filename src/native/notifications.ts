/**
 * DSHNotifications 原生模块的 JS 包装层（契约与原生成员严格一致）：
 * - 模块：NativeModules.DSHNotifications
 * - 事件：DSHNotificationPosted（NativeEventEmitter 订阅）
 * - 方法：isListenerGranted / openListenerSettings / getNotifications / clearNotifications
 *
 * 每次调用都动态读取 NativeModules（不在 import 时缓存），以便测试与原生
 * 模块延迟注册场景；JS 侧对原生返回的 payload 一律做防御性归一化。
 */
import { NativeModules, NativeEventEmitter } from 'react-native';
import type { NativeModule } from 'react-native';
import { DshNotificationRecord, normalizeNotificationRecord } from '../lib/notifications';

/** 原生模块缺失/方法缺失时抛出的明确错误（便于测试 mock 与排障）。 */
export class DSHNotificationsMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DSHNotificationsMissingError';
  }
}

/** 原生模块必须支持的方法集合 */
export interface DSHNotificationsNativeModule {
  isListenerGranted(): Promise<boolean>;
  openListenerSettings(): Promise<void>;
  getNotifications(): Promise<unknown>;
  clearNotifications(): Promise<void>;
}

const REQUIRED_METHODS: (keyof DSHNotificationsNativeModule)[] = [
  'isListenerGranted',
  'openListenerSettings',
  'getNotifications',
  'clearNotifications',
];

/**
 * 原生模块是否可用（不抛异常）：hook 用它决定 available，
 * 避免异步 unhandled rejection；模块存在且四个必需方法都是 function 才算可用。
 */
export function hasNotificationModule(): boolean {
  try {
    const mod = NativeModules.DSHNotifications as DSHNotificationsNativeModule | undefined;
    if (!mod || typeof mod !== 'object') return false;
    return REQUIRED_METHODS.every((key) => typeof mod[key] === 'function');
  } catch {
    return false;
  }
}

/**
 * 获取原生模块。每次调用都重新读取 NativeModules；缺失或方法不全抛
 * DSHNotificationsMissingError（中文错误，便于排障）。
 */
export function getDSHNotifications(): DSHNotificationsNativeModule {
  const mod = NativeModules.DSHNotifications as DSHNotificationsNativeModule | undefined;
  if (!mod) {
    throw new DSHNotificationsMissingError(
      '原生模块 DSHNotifications 不可用：请确认已安装并正确注册 ' +
        'com.wintersold1er.dshportal.notification.DshNotificationPackage',
    );
  }
  for (const key of REQUIRED_METHODS) {
    if (typeof mod[key] !== 'function') {
      throw new DSHNotificationsMissingError(`原生模块 DSHNotifications 缺少方法 ${key}`);
    }
  }
  return mod;
}

/** 通知使用权是否已授予（用户只能在系统设置手动授予）。 */
export function isNotificationListenerGranted(): Promise<boolean> {
  return getDSHNotifications().isListenerGranted();
}

/** 打开系统「通知使用权」设置页，引导用户授权。 */
export function openNotificationListenerSettings(): Promise<void> {
  return getDSHNotifications().openListenerSettings();
}

/**
 * 读取原生存储的通知列表，并用 normalizeNotificationRecord 过滤/清洗：
 * 单条无效 payload 被丢弃；返回值本身不是数组视为原生契约违规，抛出错误
 * （不假装成功返回空列表）。
 */
export async function getStoredNotifications(): Promise<DshNotificationRecord[]> {
  const raw = await getDSHNotifications().getNotifications();
  if (!Array.isArray(raw)) {
    throw new Error('DSHNotifications.getNotifications 返回了非法结果（非数组）');
  }
  const records: DshNotificationRecord[] = [];
  for (const item of raw) {
    const record = normalizeNotificationRecord(item);
    if (record) records.push(record);
  }
  return records;
}

/** 清空原生存储的通知列表。 */
export function clearStoredNotifications(): Promise<void> {
  return getDSHNotifications().clearNotifications();
}

/**
 * 订阅 DSHNotificationPosted 实时事件；payload 经 normalizeNotificationRecord
 * 归一化，无效 payload 直接丢弃（不回调）。返回句柄具备 remove() 退订。
 *
 * 注意：模块缺失时本函数会同步抛 DSHNotificationsMissingError（经
 * getDSHNotifications）。hook 层会先用 hasNotificationModule() 检测、
 * 缺失时不订阅；直接调用方需自行 try/catch。
 */
export function onNotificationPosted(
  listener: (record: DshNotificationRecord) => void,
): { remove(): void } {
  const mod = getDSHNotifications();
  const emitter = new NativeEventEmitter(mod as unknown as NativeModule);
  const sub = emitter.addListener('DSHNotificationPosted', (payload: unknown) => {
    const record = normalizeNotificationRecord(payload);
    if (!record) return; // 无效 payload：静默丢弃
    listener(record);
  });
  return { remove: () => sub.remove() };
}