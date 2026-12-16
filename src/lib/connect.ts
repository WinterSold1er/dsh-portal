import { DEFAULT_REMOTE_HOST, PortalState } from '../state/types';
import { validateConfig } from './url';
import * as native from '../native/tunnel';
import { Secrets, saveSecrets } from '../state/secrets';
import { normalizeError } from './errors';

export interface ConnectInput {
  state: PortalState;
  secrets: Secrets;
}

export interface ConnectConfirmations {
  /** 首次遇见主机密钥：UI 弹窗展示指纹，用户确认后返回 true。 */
  confirmTofu: (fingerprint: string) => Promise<boolean>;
  /** 指纹不匹配：只允许「忘记并重新信任」或取消。返回 true = 忘记并重新信任。 */
  confirmMismatch: (args: {
    expectedFingerprint: string;
    actualFingerprint: string;
  }) => Promise<boolean>;
}

export type ConnectResult =
  | { ok: true; mode: 'direct'; warnings: string[] }
  | { ok: true; mode: 'tunnel'; status: native.TunnelStatus; tofuTrusted: boolean; warnings: string[] }
  | { ok: false; code: string; message: string };

/**
 * 连接流程：校验 → 保存秘密 →（隧道模式）probe/TOFU/trust → start。
 * 失败的 code/message 已归一化（中文）。不发起自动重连。
 */
export async function connect(
  input: ConnectInput,
  confirmations: ConnectConfirmations,
): Promise<ConnectResult> {
  const { state, secrets } = input;

  const errors = validateConfig(state);
  if (Object.keys(errors).length > 0) {
    return { ok: false, code: 'INVALID_CONFIG', message: Object.values(errors)[0] ?? '配置无效' };
  }

  // 直连模式：不走 SSH，直接进入浏览页
  if (!state.tunnel.enabled) {
    // 直连模式仍保存秘密（记住则持久化），然后返回
    let warnings: string[] = [];
    try {
      warnings = await saveSecrets(state.rememberSecrets, secrets);
    } catch (e) {
      warnings = [`秘密保存失败：${e instanceof Error ? e.message : String(e)}`];
    }
    return { ok: true, mode: 'direct', warnings };
  }

  const tunnel = state.tunnel;
  const effectiveSshHost = tunnel.sshHost.trim() || state.direct.host.trim();

  // 认证秘密存在性（配置校验之外的秘密级校验：在保存秘密前完成，
  // 避免无效配置触发秘密清理/写入）
  if (tunnel.authType === 'password' && !secrets.password) {
    return { ok: false, code: 'INVALID_CONFIG', message: '请输入 SSH 密码' };
  }

  // 秘密保存：不记住则仅内存，记住则持久化（失败只记警告，不阻止连接）
  let warnings: string[] = [];
  try {
    warnings = await saveSecrets(state.rememberSecrets, secrets);
  } catch (e) {
    warnings = [`秘密保存失败：${e instanceof Error ? e.message : String(e)}`];
  }

  try {
    // 探活 + 信任检查（并发发起；读取信任状态失败则整体失败，绝不静默放行）
    const [trusted, incoming] = await Promise.all([
      native.getTrustedHostKey({ sshHost: effectiveSshHost, sshPort: tunnel.sshPort }),
      native.probeHostKey({ sshHost: effectiveSshHost, sshPort: tunnel.sshPort }),
    ]);

    let tofuTrusted = false;

    if (!trusted) {
      // 首次 TOFU：展示指纹，用户确认后 trust 再 start
      const confirm = await confirmations.confirmTofu(incoming.fingerprintSha256);
      if (!confirm) {
        return { ok: false, code: 'CANCELLED', message: '已取消' };
      }
      await native.trustHostKey({
        sshHost: effectiveSshHost,
        sshPort: tunnel.sshPort,
        algorithm: incoming.algorithm,
        publicKeyBase64: incoming.publicKeyBase64,
      });
      tofuTrusted = true;
    } else if (trusted.publicKeyBase64 === incoming.publicKeyBase64) {
      // 指纹一致：直接 start
    } else {
      // 指纹不匹配：高危确认后忘记旧密钥并以新密钥信任
      const confirm = await confirmations.confirmMismatch({
        expectedFingerprint: trusted.fingerprintSha256,
        actualFingerprint: incoming.fingerprintSha256,
      });
      if (!confirm) {
        return { ok: false, code: 'CANCELLED', message: '已取消' };
      }
      await native.forgetHostKey({ sshHost: effectiveSshHost, sshPort: tunnel.sshPort });
      await native.trustHostKey({
        sshHost: effectiveSshHost,
        sshPort: tunnel.sshPort,
        algorithm: incoming.algorithm,
        publicKeyBase64: incoming.publicKeyBase64,
      });
      tofuTrusted = false;
    }

    const startArgs: native.StartOptions = {
      sshHost: effectiveSshHost,
      sshPort: tunnel.sshPort,
      sshUser: tunnel.sshUser.trim(),
      authType: tunnel.authType,
      remoteHost: DEFAULT_REMOTE_HOST, // 固定 loopback（契约 §3.2）；state 字段仅做向后兼容
      remotePort: tunnel.remotePort,
      localPort: tunnel.localPort,
    };
    if (tunnel.authType === 'password') {
      startArgs.password = secrets.password;
    }
    const status = await native.startTunnel(startArgs);

    if (status.state !== 'connected') {
      // start 应返回 connected；异常时按错误码归一化
      const { code, message } = normalizeError({
        code: status.errorCode ?? 'FORWARD_FAILED',
        message: status.errorMessage,
      });
      return { ok: false, code, message };
    }

    return { ok: true, mode: 'tunnel', status, tofuTrusted, warnings };
  } catch (e) {
    const { code, message } = normalizeError(e);
    return { ok: false, code, message };
  }
}
