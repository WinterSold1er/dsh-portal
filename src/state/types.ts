import { validateConfig, isValidIPv4 } from '../lib/url';

/** 持久化配置（非秘密），version 1。见 docs/ARCHITECTURE.md 第 7 节。 */

export type AuthType = 'password' | 'key';

export interface DirectConfig {
  host: string;
  port: number;
}

export interface TunnelConfig {
  enabled: boolean;
  sshHost: string;
  sshPort: number;
  sshUser: string;
  authType: AuthType;
  remoteHost: string;
  remotePort: number;
  localPort: number; // 0 = 自动
}

export type ThemeMode = 'system' | 'light' | 'dark';

export interface PortalState {
  version: 1;
  direct: DirectConfig;
  tunnel: TunnelConfig;
  rememberSecrets: boolean;
  textZoom: number; // 百分比，默认 100
  autoConnect?: boolean; // 启动时自动连接，默认 false
  themeMode: ThemeMode; // 外观主题：跟随系统/白天/夜间，默认跟随系统
}

export const DEFAULT_PORT = 3080;
export const DEFAULT_SSH_PORT = 22;
export const DEFAULT_REMOTE_HOST = '127.0.0.1';
export const DEFAULT_TEXT_ZOOM = 100;
export const MIN_TEXT_ZOOM = 50;
export const MAX_TEXT_ZOOM = 200;
export const STATE_VERSION = 1 as const;

export const DEFAULT_STATE: PortalState = {
  version: STATE_VERSION,
  direct: { host: '', port: DEFAULT_PORT },
  tunnel: {
    enabled: false,
    sshHost: '',
    sshPort: DEFAULT_SSH_PORT,
    sshUser: '',
    authType: 'key',
    remoteHost: DEFAULT_REMOTE_HOST,
    remotePort: DEFAULT_PORT,
    localPort: DEFAULT_PORT, // 默认同远程端口；0 = 自动
  },
  rememberSecrets: false,
  textZoom: DEFAULT_TEXT_ZOOM,
  autoConnect: false,
  themeMode: 'system',
};

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function toStringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function toIntInRange(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n)) return fallback;
  if (n < min || n > max) return fallback;
  return n;
}

function toAuthType(value: unknown): AuthType {
  return value === 'password' ? 'password' : 'key';
}

function isValidTunnelPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535;
}

function isValidLocalPort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 65535;
}

/**
 * 归一化 / 迁移：把任意 JSON 解析结果转成合法 PortalState。
 * version !== 1 时视为无法迁移（本项目只有 v1）→ 返回默认值。
 * 字段级失败用默认值兜底，绝不抛出。
 */
export function migratePortalState(raw: unknown): PortalState {
  const obj = asRecord(raw);
  if (!obj) return DEFAULT_STATE;
  if (obj.version !== STATE_VERSION) return DEFAULT_STATE;

  const directRaw = asRecord(obj.direct) ?? {};
  const tunnelRaw = asRecord(obj.tunnel) ?? {};

  const directPort = isValidTunnelPort(directRaw.port) ? directRaw.port : DEFAULT_STATE.direct.port;

  const remotePort = isValidTunnelPort(tunnelRaw.remotePort)
    ? tunnelRaw.remotePort
    : directPort;

  const localPort = isValidLocalPort(tunnelRaw.localPort)
    ? tunnelRaw.localPort
    : remotePort;

  const textZoom = toIntInRange(obj.textZoom, DEFAULT_STATE.textZoom, MIN_TEXT_ZOOM, MAX_TEXT_ZOOM);

  return {
    version: STATE_VERSION,
    direct: {
      host: toStringOr(directRaw.host, '').trim(),
      port: directPort,
    },
    tunnel: {
      enabled: tunnelRaw.enabled === true,
      sshHost: toStringOr(tunnelRaw.sshHost, '').trim(),
      sshPort: isValidTunnelPort(tunnelRaw.sshPort) ? tunnelRaw.sshPort : DEFAULT_SSH_PORT,
      sshUser: toStringOr(tunnelRaw.sshUser, '').trim(),
      authType: toAuthType(tunnelRaw.authType),
      remoteHost: toStringOr(tunnelRaw.remoteHost, DEFAULT_REMOTE_HOST).trim() || DEFAULT_REMOTE_HOST,
      remotePort,
      localPort,
    },
    rememberSecrets: obj.rememberSecrets === true,
    textZoom,
    autoConnect: obj.autoConnect === true,
    themeMode: obj.themeMode === 'light' || obj.themeMode === 'dark' ? obj.themeMode : 'system',
  };
}

/** 字段级校验（schema）：返回字段 → 中文错误消息。 */
export function validatePortalState(state: PortalState): Record<string, string> {
  return validateConfig(state);
}

/** 供测试与排障使用的：IPv4 校验在此复用，保证 url.ts 与 state 一致。 */
export function isValidIPv4Literal(host: string): boolean {
  return isValidIPv4(host);
}
