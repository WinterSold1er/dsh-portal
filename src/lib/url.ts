/**
 * URL 构建与字段级校验。
 * 校验错误信息为中文，供连接页字段级提示使用。
 */

export interface ConfigSchemaInput {
  direct: { host: string; port: number };
  tunnel: {
    enabled: boolean;
    sshHost: string;
    sshPort: number;
    sshUser: string;
    authType: 'password' | 'key';
    remoteHost: string;
    remotePort: number;
    localPort: number;
  };
  textZoom?: number;
}

/** 解析 IPv4 地址（4 段 0-255），非合法返回 false。 */
export function isValidIPv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

/** 判断是否为 IPv6 字面量（包含冒号且只含合法 IPv6 字符）。 */
export function isIPv6Literal(host: string): boolean {
  if (!host.includes(':')) return false;
  if (!/^[0-9a-fA-F:.]+$/.test(host)) return false;
  // 至少有两个冒号（或 IPv4-mapped ::ffff:...）以免把 "host:22" 误判为 IPv6
  return host.split(':').length >= 2;
}

function isValidHostSyntax(host: string): boolean {
  if (isValidIPv4(host)) return true;
  if (isIPv6Literal(host)) return true;
  if (host.length > 253) return false;
  const labels = host.split('.');
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (!/^[A-Za-z0-9-]+$/.test(label)) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
  }
  return true;
}

/**
 * host 校验：非空、禁空白/CRLF、合法主机名/IPv4/IPv6。
 * 返回中文错误消息；合法返回 null。
 */
export function validateHost(host: unknown): string | null {
  if (typeof host !== 'string' || host.trim().length === 0) {
    return '请输入服务器地址';
  }
  const h = host.trim();
  // eslint-disable-next-line no-control-regex
  if (/[\s\x00-\x1f\x7f]/.test(h) || /[\r\n]/.test(h)) {
    return '服务器地址不能包含空白字符或换行';
  }
  if (!isValidHostSyntax(h)) {
    return '服务器地址格式不正确（支持域名、IPv4、IPv6）';
  }
  return null;
}

/** 端口校验（1–65535）。返回中文错误消息；合法返回 null。 */
export function validatePort(port: unknown): string | null {
  const n = typeof port === 'string' ? Number(port.trim()) : port;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 65535) {
    return '端口必须是 1–65535 的整数';
  }
  return null;
}

/** 本地端口校验（0–65535，0=自动）。 */
export function validatePortAllowZero(port: unknown): string | null {
  const n = typeof port === 'string' ? Number(port.trim()) : port;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 65535) {
    return '本地端口必须是 0–65535 的整数（0=自动）';
  }
  return null;
}

/** 主机用于 URL 构建：IPv6 加方括号。 */
export function formatHost(host: string): string {
  const h = host.trim();
  if (h.startsWith('[') && h.endsWith(']')) return h;
  if (isIPv6Literal(h)) return `[${h}]`;
  return h;
}

/** 直连 URL：http://${host}:${port}/（IPv6 加方括号）。 */
export function buildDirectUrl(host: string, port: number): string {
  if (validateHost(host) !== null) throw new Error(`非法服务器地址: ${host}`);
  if (validatePort(port) !== null) throw new Error(`非法服务器端口: ${port}`);
  return `http://${formatHost(host)}:${port}/`;
}

/** 隧道 URL：http://127.0.0.1:${localPort}/（localPort 为实际分配的端口）。 */
export function buildTunnelUrl(localPort: number): string {
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) {
    throw new Error(`非法本地端口: ${localPort}`);
  }
  return `http://127.0.0.1:${localPort}/`;
}

/** 仅允许 http/https 导航（其它 scheme 由 App 拦截）。 */
export function isAllowedNavigationUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/**
 * 配置 schema 校验：返回字段 → 中文错误消息的映射。
 * 每个可选 sub-field 仅在 tunnel.enabled 时校验。
 */
export function validateConfig(input: ConfigSchemaInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input || typeof input !== 'object') {
    return { 'direct.host': '配置为空' };
  }

  const directHostErr = validateHost(input.direct?.host);
  if (directHostErr) errors['direct.host'] = directHostErr;

  const directPortErr = validatePort(input.direct?.port);
  if (directPortErr) errors['direct.port'] = directPortErr;

  if (input.tunnel?.enabled) {
    if (input.tunnel.authType !== 'password' && input.tunnel.authType !== 'key') {
      errors['tunnel.authType'] = '认证方式必须是密码或私钥';
    }

    // sshHost 留空 = 与服务器地址相同（已在 direct.host 校验）
    if (input.tunnel.sshHost && input.tunnel.sshHost.trim().length > 0) {
      const e = validateHost(input.tunnel.sshHost);
      if (e) errors['tunnel.sshHost'] = `SSH 主机：${e}`;
    }

    const sshPortErr = validatePort(input.tunnel.sshPort);
    if (sshPortErr) errors['tunnel.sshPort'] = `SSH 端口：${sshPortErr}`;

    if (typeof input.tunnel.sshUser !== 'string' || input.tunnel.sshUser.trim().length === 0) {
      errors['tunnel.sshUser'] = '请输入 SSH 用户名';
    }

    const remotePortErr = validatePort(input.tunnel.remotePort);
    if (remotePortErr) errors['tunnel.remotePort'] = `远程端口：${remotePortErr}`;

    const localPortErr = validatePortAllowZero(input.tunnel.localPort);
    if (localPortErr) errors['tunnel.localPort'] = `本地端口：${localPortErr}`;
  }

  if (input.textZoom !== undefined) {
    const z = input.textZoom;
    if (!Number.isInteger(z) || z < 50 || z > 200) {
      errors['textZoom'] = '文字缩放必须是 50–200 的整数';
    }
  }

  return errors;
}
