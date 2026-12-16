import { describe, it, expect } from '@jest/globals';
import {
  DEFAULT_STATE,
  migratePortalState,
  validatePortalState,
  PortalState,
  STATE_VERSION,
} from '../../src/state/types';
import { DEFAULT_PORT } from '../../src/state/types';

describe('DEFAULT_STATE', () => {
  it('字段齐全，version 1', () => {
    expect(DEFAULT_STATE.version).toBe(1);
    expect(STATE_VERSION).toBe(1);
    expect(DEFAULT_STATE.direct.port).toBe(3080);
    expect(DEFAULT_STATE.tunnel.sshPort).toBe(22);
    expect(DEFAULT_STATE.tunnel.remoteHost).toBe('127.0.0.1');
    expect(DEFAULT_STATE.rememberSecrets).toBe(false);
    expect(DEFAULT_STATE.textZoom).toBe(100);
    expect(DEFAULT_STATE.tunnel.localPort).toBe(3080);
    expect(DEFAULT_STATE.themeMode).toBe('system');
  });
});

describe('migratePortalState', () => {
  it('空/非对象输入 → 默认值', () => {
    expect(migratePortalState(null)).toEqual(DEFAULT_STATE);
    expect(migratePortalState(undefined)).toEqual(DEFAULT_STATE);
    expect(migratePortalState('garbage')).toEqual(DEFAULT_STATE);
    expect(migratePortalState(42)).toEqual(DEFAULT_STATE);
    expect(migratePortalState([])).toEqual(DEFAULT_STATE);
  });

  it('version !== 1 → 默认值（本项目只有 v1）', () => {
    const r = migratePortalState({ version: 0 });
    expect(r).toEqual(DEFAULT_STATE);
    const r2 = migratePortalState({ version: 99 });
    expect(r2).toEqual(DEFAULT_STATE);
  });

  it('完整 v1 输入 → 保留字段（除 version 外）', () => {
    const input = {
      version: 1,
      direct: { host: 'dsh.example.com', port: 8080 },
      tunnel: {
        enabled: true,
        sshHost: 'ssh.example.com',
        sshPort: 2222,
        sshUser: 'csy',
        authType: 'key',
        remoteHost: '10.0.0.1',
        remotePort: 9090,
        localPort: 0,
      },
      rememberSecrets: true,
      textZoom: 150,
    };
    const r = migratePortalState(input);
    expect(r.direct.host).toBe('dsh.example.com');
    expect(r.direct.port).toBe(8080);
    expect(r.tunnel.enabled).toBe(true);
    expect(r.tunnel.sshHost).toBe('ssh.example.com');
    expect(r.tunnel.sshPort).toBe(2222);
    expect(r.tunnel.sshUser).toBe('csy');
    expect(r.tunnel.authType).toBe('key');
    expect(r.tunnel.remoteHost).toBe('10.0.0.1');
    expect(r.tunnel.remotePort).toBe(9090);
    expect(r.tunnel.localPort).toBe(0);
    expect(r.rememberSecrets).toBe(true);
    expect(r.textZoom).toBe(150);
    expect(r.version).toBe(1);
  });

  it('部分字段 → 其余字段用默认值兜底', () => {
    const r = migratePortalState({
      version: 1,
      direct: { host: 'h', port: 80 },
    });
    expect(r.direct.host).toBe('h');
    expect(r.direct.port).toBe(80);
    expect(r.tunnel.enabled).toBe(false);
    expect(r.tunnel.sshPort).toBe(22);
    expect(r.tunnel.remoteHost).toBe('127.0.0.1');
    expect(r.textZoom).toBe(100);
  });

  it('非法 port → 默认值', () => {
    const r = migratePortalState({
      version: 1,
      direct: { host: 'h', port: 70000 },
      tunnel: { enabled: true, sshPort: 0, remotePort: -1, localPort: 70000 },
    });
    expect(r.direct.port).toBe(DEFAULT_PORT);
    expect(r.tunnel.sshPort).toBe(22);
    expect(r.tunnel.remotePort).toBe(DEFAULT_PORT);
    expect(r.tunnel.localPort).toBe(DEFAULT_PORT);
  });

  it('非法 textZoom → 默认值', () => {
    const r = migratePortalState({ version: 1, textZoom: 999 });
    expect(r.textZoom).toBe(100);
    const r2 = migratePortalState({ version: 1, textZoom: 30 });
    expect(r2.textZoom).toBe(100);
    const r3 = migratePortalState({ version: 1, textZoom: 100.7 });
    expect(r3.textZoom).toBe(100);
  });

  it('非法 authType → key（默认）', () => {
    const r = migratePortalState({ version: 1, tunnel: { enabled: true, authType: 'token' } });
    expect(r.tunnel.authType).toBe('key');
  });

  it('默认 authType 为 key，autoConnect 为 false', () => {
    expect(DEFAULT_STATE.tunnel.authType).toBe('key');
    expect(DEFAULT_STATE.autoConnect).toBe(false);
  });

  it('autoConnect 仅真 boolean 为 true', () => {
    expect(migratePortalState({ version: 1, autoConnect: true }).autoConnect).toBe(true);
    expect(migratePortalState({ version: 1, autoConnect: 'yes' }).autoConnect).toBe(false);
    expect(migratePortalState({ version: 1 }).autoConnect).toBe(false);
  });

  it('rememberSecrets 仅真 boolean 为 true', () => {
    expect(migratePortalState({ version: 1, rememberSecrets: true }).rememberSecrets).toBe(true);
    expect(migratePortalState({ version: 1, rememberSecrets: 'yes' }).rememberSecrets).toBe(false);
    expect(migratePortalState({ version: 1, rememberSecrets: 1 }).rememberSecrets).toBe(false);
  });

  it('themeMode: light/dark 保留，非法/缺失 → system', () => {
    expect(migratePortalState({ version: 1, themeMode: 'light' }).themeMode).toBe('light');
    expect(migratePortalState({ version: 1, themeMode: 'dark' }).themeMode).toBe('dark');
    expect(migratePortalState({ version: 1, themeMode: 'system' }).themeMode).toBe('system');
    expect(migratePortalState({ version: 1 }).themeMode).toBe('system');
    expect(migratePortalState({ version: 1, themeMode: 'blue' }).themeMode).toBe('system');
    expect(migratePortalState({ version: 1, themeMode: '' }).themeMode).toBe('system');
    expect(migratePortalState({ version: 1, themeMode: null }).themeMode).toBe('system');
    expect(migratePortalState({ version: 1, themeMode: 1 }).themeMode).toBe('system');
  });

  it('老存档（无 themeMode）→ system，其它字段不丢', () => {
    const r = migratePortalState({
      version: 1,
      direct: { host: 'dsh.example.com', port: 8080 },
      tunnel: {
        enabled: true,
        sshHost: 'ssh.example.com',
        sshPort: 2222,
        sshUser: 'csy',
        authType: 'key',
        remoteHost: '10.0.0.1',
        remotePort: 9090,
        localPort: 0,
      },
      rememberSecrets: true,
      textZoom: 150,
    });
    expect(r.themeMode).toBe('system');
    expect(r.direct.host).toBe('dsh.example.com');
    expect(r.tunnel.sshPort).toBe(2222);
    expect(r.rememberSecrets).toBe(true);
    expect(r.textZoom).toBe(150);
  });

  it('完整 v1 输入带 themeMode 保留（其它字段不丢）', () => {
    const r = migratePortalState({
      version: 1,
      direct: { host: 'h', port: 8080 },
      tunnel: { enabled: false },
      rememberSecrets: false,
      textZoom: 110,
      autoConnect: true,
      themeMode: 'dark',
    });
    expect(r.themeMode).toBe('dark');
    expect(r.autoConnect).toBe(true);
    expect(r.textZoom).toBe(110);
    expect(r.version).toBe(1);
  });
});

describe('validatePortalState', () => {
  it('默认配置：直连模式 host 为空 → direct.host 错误', () => {
    const r = validatePortalState(DEFAULT_STATE);
    expect(r['direct.host']).toBeTruthy();
  });

  it('合法直连配置 → 空映射', () => {
    const valid: PortalState = {
      ...DEFAULT_STATE,
      direct: { host: 'dsh.example.com', port: 3080 },
    };
    expect(validatePortalState(valid)).toEqual({});
  });

  it('合法隧道配置 → 空映射', () => {
    const valid: PortalState = {
      ...DEFAULT_STATE,
      direct: { host: '192.168.1.10', port: 3080 },
      tunnel: {
        ...DEFAULT_STATE.tunnel,
        enabled: true,
        sshHost: '',
        sshUser: 'csy',
        authType: 'password',
      },
    };
    expect(validatePortalState(valid)).toEqual({});
  });
});
