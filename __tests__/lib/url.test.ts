import { describe, it, expect } from '@jest/globals';
import {
  formatHost,
  buildDirectUrl,
  buildTunnelUrl,
  validateHost,
  validatePort,
  validatePortAllowZero,
  isAllowedNavigationUrl,
  isValidIPv4,
  isIPv6Literal,
  validateConfig,
  ConfigSchemaInput,
} from '../../src/lib/url';

describe('formatHost', () => {
  it('保留普通主机名', () => {
    expect(formatHost('dsh.example.com')).toBe('dsh.example.com');
    expect(formatHost('localhost')).toBe('localhost');
  });

  it('保留 IPv4', () => {
    expect(formatHost('192.168.1.10')).toBe('192.168.1.10');
  });

  it('IPv6 加方括号', () => {
    expect(formatHost('2001:db8::1')).toBe('[2001:db8::1]');
    expect(formatHost('::1')).toBe('[::1]');
  });

  it('已方括号 IPv6 不重复包裹', () => {
    expect(formatHost('[2001:db8::1]')).toBe('[2001:db8::1]');
  });
});

describe('buildDirectUrl', () => {
  it('构建直连 URL', () => {
    expect(buildDirectUrl('dsh.example.com', 3080)).toBe('http://dsh.example.com:3080/');
    expect(buildDirectUrl('192.168.1.10', 3080)).toBe('http://192.168.1.10:3080/');
  });

  it('IPv6 加方括号', () => {
    expect(buildDirectUrl('2001:db8::1', 3080)).toBe('http://[2001:db8::1]:3080/');
  });

  it('非法地址或端口抛错', () => {
    expect(() => buildDirectUrl('', 3080)).toThrow();
    expect(() => buildDirectUrl('dsh.example.com', 0)).toThrow();
    expect(() => buildDirectUrl('host with space', 3080)).toThrow();
  });
});

describe('buildTunnelUrl', () => {
  it('构建隧道 URL 绑定 127.0.0.1', () => {
    expect(buildTunnelUrl(3080)).toBe('http://127.0.0.1:3080/');
    expect(buildTunnelUrl(1)).toBe('http://127.0.0.1:1/');
  });

  it('非法本地端口抛错', () => {
    expect(() => buildTunnelUrl(0)).toThrow();
    expect(() => buildTunnelUrl(65536)).toThrow();
    expect(() => buildTunnelUrl(1.5)).toThrow();
  });
});

describe('isValidIPv4 / isIPv6Literal', () => {
  it('IPv4 边界', () => {
    expect(isValidIPv4('0.0.0.0')).toBe(true);
    expect(isValidIPv4('255.255.255.255')).toBe(true);
    expect(isValidIPv4('256.0.0.0')).toBe(false);
    expect(isValidIPv4('1.2.3')).toBe(false);
    expect(isValidIPv4('1.2.3.4.5')).toBe(false);
    expect(isValidIPv4('a.b.c.d')).toBe(false);
  });

  it('IPv6 字面量', () => {
    expect(isIPv6Literal('2001:db8::1')).toBe(true);
    expect(isIPv6Literal('::1')).toBe(true);
    expect(isIPv6Literal('::ffff:192.168.1.10')).toBe(true);
    expect(isIPv6Literal('localhost')).toBe(false);
    expect(isIPv6Literal('host:22')).toBe(false);
  });
});

describe('validateHost', () => {
  it('非空、纯主机名', () => {
    expect(validateHost('dsh.example.com')).toBeNull();
    expect(validateHost('localhost')).toBeNull();
    expect(validateHost('192.168.1.10')).toBeNull();
    expect(validateHost('2001:db8::1')).toBeNull();
  });

  it('空值返回错误', () => {
    expect(validateHost('')).toBeTruthy();
    expect(validateHost('   ')).toBeTruthy();
    expect(validateHost(null)).toBeTruthy();
    expect(validateHost(undefined)).toBeTruthy();
    expect(validateHost(123)).toBeTruthy();
  });

  it('禁空白/CRLF', () => {
    expect(validateHost('host name')).toBeTruthy();
    expect(validateHost('host\nname')).toBeTruthy();
    expect(validateHost('host\rname')).toBeTruthy();
    expect(validateHost('host\tname')).toBeTruthy();
  });

  it('非法语法', () => {
    expect(validateHost('-bad-.com')).toBeTruthy();
    expect(validateHost('host..com')).toBeTruthy();
    expect(validateHost('h'.repeat(254))).toBeTruthy();
  });
});

describe('validatePort', () => {
  it('合法端口', () => {
    expect(validatePort(1)).toBeNull();
    expect(validatePort(65535)).toBeNull();
    expect(validatePort(3080)).toBeNull();
    expect(validatePort('3080')).toBeNull();
  });

  it('非法端口', () => {
    expect(validatePort(0)).toBeTruthy();
    expect(validatePort(65536)).toBeTruthy();
    expect(validatePort(1.5)).toBeTruthy();
    expect(validatePort('abc')).toBeTruthy();
    expect(validatePort(NaN)).toBeTruthy();
    expect(validatePort(undefined)).toBeTruthy();
  });
});

describe('validatePortAllowZero', () => {
  it('允许 0', () => {
    expect(validatePortAllowZero(0)).toBeNull();
    expect(validatePortAllowZero(65535)).toBeNull();
  });

  it('拒绝越界', () => {
    expect(validatePortAllowZero(-1)).toBeTruthy();
    expect(validatePortAllowZero(65536)).toBeTruthy();
  });
});

describe('isAllowedNavigationUrl', () => {
  it('允许 http/https', () => {
    expect(isAllowedNavigationUrl('http://127.0.0.1:3080/')).toBe(true);
    expect(isAllowedNavigationUrl('https://dsh.example.com/')).toBe(true);
    expect(isAllowedNavigationUrl('HTTP://HOST/')).toBe(true);
    expect(isAllowedNavigationUrl('  https://HOST  ')).toBe(true);
  });

  it('拦截其他 scheme', () => {
    expect(isAllowedNavigationUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedNavigationUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedNavigationUrl('ftp://host/')).toBe(false);
    expect(isAllowedNavigationUrl('about:blank')).toBe(false);
    expect(isAllowedNavigationUrl('not-a-url')).toBe(false);
  });
});

describe('validateConfig', () => {
  const validDirect: ConfigSchemaInput = {
    direct: { host: 'dsh.example.com', port: 3080 },
    tunnel: {
      enabled: false,
      sshHost: '',
      sshPort: 22,
      sshUser: '',
      authType: 'password',
      remoteHost: '127.0.0.1',
      remotePort: 3080,
      localPort: 3080,
    },
  };

  it('直连模式合法', () => {
    expect(validateConfig(validDirect)).toEqual({});
  });

  it('直连模式忽略 SSH 字段', () => {
    expect(validateConfig({ ...validDirect, tunnel: { ...validDirect.tunnel, enabled: false, sshPort: 0, sshUser: '' } })).toEqual({});
  });

  it('直连模式：地址非法', () => {
    const r = validateConfig({ ...validDirect, direct: { host: '', port: 3080 } });
    expect(r['direct.host']).toBeTruthy();
  });

  it('直连模式：端口非法', () => {
    const r = validateConfig({ ...validDirect, direct: { host: 'dsh.example.com', port: 0 } });
    expect(r['direct.port']).toBeTruthy();
  });

  const validTunnel: ConfigSchemaInput = {
    direct: { host: '192.168.1.10', port: 3080 },
    tunnel: {
      enabled: true,
      sshHost: '192.168.1.10',
      sshPort: 22,
      sshUser: 'csy',
      authType: 'password',
      remoteHost: '127.0.0.1',
      remotePort: 3080,
      localPort: 3080,
    },
    textZoom: 100,
  };

  it('隧道模式合法', () => {
    expect(validateConfig(validTunnel)).toEqual({});
  });

  it('隧道模式允许留空 sshHost（与服务器地址相同）', () => {
    const r = validateConfig({ ...validTunnel, tunnel: { ...validTunnel.tunnel, sshHost: '' } });
    expect(r['tunnel.sshHost']).toBeUndefined();
  });

  it('隧道模式缺用户名', () => {
    const r = validateConfig({ ...validTunnel, tunnel: { ...validTunnel.tunnel, sshUser: '  ' } });
    expect(r['tunnel.sshUser']).toBeTruthy();
  });

  it('隧道模式 SSH 端口非法', () => {
    const r = validateConfig({ ...validTunnel, tunnel: { ...validTunnel.tunnel, sshPort: 99999 } });
    expect(r['tunnel.sshPort']).toBeTruthy();
  });

  it('隧道模式本地端口越界', () => {
    const r = validateConfig({ ...validTunnel, tunnel: { ...validTunnel.tunnel, localPort: 65536 } });
    expect(r['tunnel.localPort']).toBeTruthy();
  });

  it('远程主机字段不再作 schema 校验（连接时固定为 loopback，原生侧自行校验）', () => {
    const r = validateConfig({ ...validTunnel, tunnel: { ...validTunnel.tunnel, remoteHost: 'bad host' } });
    expect(r['tunnel.remoteHost']).toBeUndefined();
  });

  it('隧道模式认证方式非法', () => {
    const r = validateConfig({ ...validTunnel, tunnel: { ...validTunnel.tunnel, authType: 'token' as never } });
    expect(r['tunnel.authType']).toBeTruthy();
  });

  it('文字缩放越界', () => {
    const r = validateConfig({ ...validDirect, textZoom: 0 });
    expect(r['textZoom']).toBeTruthy();
    const r2 = validateConfig({ ...validDirect, textZoom: 201 });
    expect(r2['textZoom']).toBeTruthy();
  });

  it('文字缩放非整数', () => {
    const r = validateConfig({ ...validDirect, textZoom: 100.5 });
    expect(r['textZoom']).toBeTruthy();
  });
});
