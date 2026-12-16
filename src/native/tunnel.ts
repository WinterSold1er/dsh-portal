import { NativeModules, NativeEventEmitter } from 'react-native';
import type { NativeModule } from 'react-native';

/** App 密钥对信息（ensureKey / regenerateKey 的返回形状） */
export interface AppKeyInfo {
  publicKey: string;
  fingerprintSha256: string;
  algorithm: string;
  keyPath: string;
}

/** 主机公钥信息（probeHostKey / getTrustedHostKey 的共同返回形状） */
export interface HostKeyInfo {
  algorithm: string;
  fingerprintSha256: string;
  publicKeyBase64: string;
}

export type AuthType = 'password' | 'key';

export type TunnelState = 'idle' | 'connecting' | 'connected' | 'error';

export interface TunnelStatus {
  state: TunnelState;
  localPort: number | null;
  sshHost: string;
  sshPort: number;
  remoteHost: string;
  remotePort: number;
  hostKeyFingerprint?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface StartOptions {
  sshHost: string;
  sshPort: number;
  sshUser: string;
  authType: AuthType;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  remoteHost: string;
  remotePort: number;
  localPort: number; // 0 = 让系统分配
  connectTimeoutMs?: number;
}

export interface TrustHostKeyOptions {
  sshHost: string;
  sshPort: number;
  algorithm: string;
  publicKeyBase64: string;
}

/** 原生模块缺失时抛出的明确错误（便于测试 mock 与排障） */
export class DSHTunnelMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DSHTunnelMissingError';
  }
}

/** 原生模块必须支持的方法集合 */
export interface DSHTunnelNativeModule {
  probeHostKey(args: { sshHost: string; sshPort: number }): Promise<HostKeyInfo>;
  trustHostKey(args: TrustHostKeyOptions): Promise<void>;
  forgetHostKey(args: { sshHost: string; sshPort: number }): Promise<void>;
  getTrustedHostKey(args: { sshHost: string; sshPort: number }): Promise<HostKeyInfo | null>;
  start(args: StartOptions): Promise<TunnelStatus>;
  stop(): Promise<TunnelStatus>;
  getStatus(): Promise<TunnelStatus>;
  saveState(json: string): Promise<void>;
  loadState(): Promise<string | null>;
  setSecret(key: string, value: string): Promise<void>;
  getSecret(key: string): Promise<string | null>;
  deleteSecret(key: string): Promise<void>;
  ensureKey?(): Promise<AppKeyInfo>;
  getPublicKey?(): Promise<string | null>;
  regenerateKey?(): Promise<AppKeyInfo>;
  copyToClipboard?(text: string): Promise<void>;
}

/**
 * 获取原生模块。每次调用都重新读取 NativeModules（不在 import 时缓存），
 * 以便 Jest 能在模块加载之后替换 mock。
 */
export function getDSHTunnel(): DSHTunnelNativeModule {
  const mod = NativeModules.DSHTunnel as DSHTunnelNativeModule | undefined;
  if (!mod) {
    throw new DSHTunnelMissingError(
      '原生模块 DSHTunnel 不可用：请确认已安装并正确注册 SshTunnelPackage（Kotlin: com.wintersold1er.dshportal.tunnel）',
    );
  }
  const required: (keyof DSHTunnelNativeModule)[] = [
    'probeHostKey',
    'trustHostKey',
    'forgetHostKey',
    'getTrustedHostKey',
    'start',
    'stop',
    'getStatus',
    'saveState',
    'loadState',
    'setSecret',
    'getSecret',
    'deleteSecret',
  ];
  for (const key of required) {
    if (typeof mod[key] !== 'function') {
      throw new DSHTunnelMissingError(`原生模块 DSHTunnel 缺少方法 ${key}`);
    }
  }
  return mod;
}

export function probeHostKey(args: { sshHost: string; sshPort: number }): Promise<HostKeyInfo> {
  return getDSHTunnel().probeHostKey(args);
}

export function trustHostKey(args: TrustHostKeyOptions): Promise<void> {
  return getDSHTunnel().trustHostKey(args);
}

export function forgetHostKey(args: { sshHost: string; sshPort: number }): Promise<void> {
  return getDSHTunnel().forgetHostKey(args);
}

export function getTrustedHostKey(args: {
  sshHost: string;
  sshPort: number;
}): Promise<HostKeyInfo | null> {
  return getDSHTunnel().getTrustedHostKey(args);
}

export function startTunnel(args: StartOptions): Promise<TunnelStatus> {
  return getDSHTunnel().start(args);
}

export function stopTunnel(): Promise<TunnelStatus> {
  return getDSHTunnel().stop();
}

export function getTunnelStatus(): Promise<TunnelStatus> {
  return getDSHTunnel().getStatus();
}

export function saveState(json: string): Promise<void> {
  return getDSHTunnel().saveState(json);
}

export function loadState(): Promise<string | null> {
  return getDSHTunnel().loadState();
}

export function setSecret(key: string, value: string): Promise<void> {
  return getDSHTunnel().setSecret(key, value);
}

export function getSecret(key: string): Promise<string | null> {
  return getDSHTunnel().getSecret(key);
}

export function deleteSecret(key: string): Promise<void> {
  return getDSHTunnel().deleteSecret(key);
}

export async function ensureKey(): Promise<AppKeyInfo> {
  const mod = getDSHTunnel();
  if (typeof mod.ensureKey !== 'function') {
    throw new DSHTunnelMissingError('原生模块 DSHTunnel 缺少方法 ensureKey');
  }
  return mod.ensureKey();
}

export async function getPublicKey(): Promise<string | null> {
  const mod = getDSHTunnel();
  if (typeof mod.getPublicKey !== 'function') {
    throw new DSHTunnelMissingError('原生模块 DSHTunnel 缺少方法 getPublicKey');
  }
  return mod.getPublicKey();
}

export async function regenerateKey(): Promise<AppKeyInfo> {
  const mod = getDSHTunnel();
  if (typeof mod.regenerateKey !== 'function') {
    throw new DSHTunnelMissingError('原生模块 DSHTunnel 缺少方法 regenerateKey');
  }
  return mod.regenerateKey();
}

export async function copyToClipboard(text: string): Promise<void> {
  const mod = getDSHTunnel();
  if (typeof mod.copyToClipboard !== 'function') {
    throw new DSHTunnelMissingError('原生模块 DSHTunnel 缺少方法 copyToClipboard');
  }
  return mod.copyToClipboard(text);
}

/** 订阅 DSHTunnelStatusChanged 事件；返回订阅句柄（unsubscribe）。 */
export function onTunnelStatusChanged(
  listener: (status: TunnelStatus) => void,
): { remove: () => void } {
  const mod = getDSHTunnel();
  const emitter = new NativeEventEmitter(mod as unknown as NativeModule);
  const sub = emitter.addListener('DSHTunnelStatusChanged', (status: TunnelStatus) => {
    listener(status);
  });
  return { remove: () => sub.remove() };
}
