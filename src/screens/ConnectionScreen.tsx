import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  View,
} from 'react-native';
import {
  PortalState,
  validatePortalState,
  DEFAULT_PORT,
  DEFAULT_REMOTE_HOST,
  DEFAULT_SSH_PORT,
  MIN_TEXT_ZOOM,
  MAX_TEXT_ZOOM,
  ThemeMode,
} from '../state/types';
import { resolveSchemeForMode } from '../lib/theme';
import { Secrets } from '../state/secrets';
import { connect, ConnectConfirmations, ConnectResult } from '../lib/connect';
import { normalizeError, errorMessageForCode } from '../lib/errors';
import {
  AppKeyInfo,
  copyToClipboard,
  ensureKey,
  probeHostKey,
  regenerateKey,
} from '../native/tunnel';
import { scaledFont } from '../lib/text';
import NotificationsCard from '../components/NotificationsCard';
import { DshNotificationRecord } from '../lib/notifications';

/** 连接页通知卡片所需的数据与回调（全部可选，保持向后兼容）。 */
export interface ConnectionNotificationPanelProps {
  available: boolean;
  listenerGranted: boolean | null;
  notifications: DshNotificationRecord[];
  error: string | null;
  onOpenListenerSettings: () => void;
  onClear: () => void;
  /** 列表项「打开对话」回调（record.structured.session 合法时才显示按钮）。 */
  onOpenNotification?: (record: DshNotificationRecord) => void;
}

interface ConnectionScreenProps {
  draft: PortalState;
  secrets: Secrets;
  onChangeDraft: (next: PortalState) => void;
  onChangeSecrets: (next: Secrets) => void;
  confirmations: ConnectConfirmations;
  onConnected: (result: Extract<ConnectResult, { ok: true }>) => void;
  persistError: string | null;
  autoConnectPending?: boolean;
  onAutoConnectHandled?: () => void;
  notificationPanel?: ConnectionNotificationPanelProps;
  /** 已记录的会话目标（深链/通知点击而尚未连接）：非空时显示非阻断提示。 */
  pendingSessionNotice?: string | null;
}

const DARK = {
  bg: '#0b0f14',
  card: '#151c24',
  border: '#2a3542',
  input: '#10161d',
  text: '#e8edf3',
  sub: '#9aa7b5',
  accent: '#4da6ff',
  danger: '#ff6464',
  ok: '#4ade80',
  warn: '#fbbf24',
  disabled: '#3a4757',
};

const LIGHT = {
  bg: '#f2f5f9',
  card: '#ffffff',
  border: '#d7dee6',
  input: '#ffffff',
  text: '#1a2330',
  sub: '#5c6b7d',
  accent: '#0b6bcb',
  danger: '#d92d20',
  ok: '#1a7f37',
  warn: '#b45309',
  disabled: '#b6c2ce',
};

/** 有界内联样式：随文字缩放与外观模式自适应（跟随系统 / 白天 / 夜间）。 */
export function useTheme(themeMode: ThemeMode = 'system') {
  const osScheme = useColorScheme();
  const isDark = resolveSchemeForMode(themeMode, osScheme) === 'dark';
  const c = isDark ? DARK : LIGHT;
  return c;
}

function FieldLabel({ text, c }: { text: string; c: typeof DARK }) {
  return (
    <Text style={{ color: c.sub, fontSize: 12, marginBottom: 4, fontWeight: '600' }}>{text}</Text>
  );
}

function ErrorText({ message, c }: { message: string; c: typeof DARK }) {
  return (
    <Text testID="field-error" style={{ color: c.danger, fontSize: 12, marginTop: 4 }}>
      {message}
    </Text>
  );
}

export default function ConnectionScreen({
  draft,
  secrets,
  onChangeDraft,
  onChangeSecrets,
  confirmations,
  onConnected,
  persistError,
  autoConnectPending,
  onAutoConnectHandled,
  notificationPanel,
  pendingSessionNotice,
}: ConnectionScreenProps) {
  const theme = useTheme(draft.themeMode);
  const [connecting, setConnecting] = useState(false);
  const [testingSsh, setTestingSsh] = useState(false);
  const [touched, setTouched] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [keyInfo, setKeyInfo] = useState<AppKeyInfo | null>(null);
  const [keyLoading, setKeyLoading] = useState(true);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regenerateConfirmVisible, setRegenerateConfirmVisible] = useState(false);
  const [regenerateNotice, setRegenerateNotice] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoConnectRanRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setKeyLoading(true);
    setKeyError(null);
    void (async () => {
      try {
        const info = await ensureKey();
        if (cancelled) return;
        setKeyInfo(info);
        setKeyError(null);
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : String(e);
        setKeyError(msg || '原生密钥模块不可用');
        setKeyInfo(null);
      } finally {
        if (!cancelled) setKeyLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const zoom = draft.textZoom;
  const fs = (base: number) => scaledFont(zoom, base);

  const errors = useMemo(() => validatePortalState(draft), [draft]);
  const hasErrors = Object.keys(errors).length > 0;

  const setTunnel = (patch: Partial<PortalState['tunnel']>) =>
    onChangeDraft({ ...draft, tunnel: { ...draft.tunnel, ...patch } });

  const setDirect = (patch: Partial<PortalState['direct']>) =>
    onChangeDraft({ ...draft, direct: { ...draft.direct, ...patch } });

  const handleConnect = async () => {
    setTouched(true);
    const errs = validatePortalState(draft);
    if (Object.keys(errs).length > 0) {
      setError({ code: 'INVALID_CONFIG', message: Object.values(errs)[0] ?? '配置无效' });
      setTestResult(null);
      return;
    }
    setConnecting(true);
    setError(null);
    setTestResult(null);
    try {
      const result = await connect({ state: draft, secrets }, confirmations);
      if (result.ok) {
        onConnected(result);
      } else {
        setError({ code: result.code, message: result.message });
      }
    } catch (e) {
      const { code, message } = normalizeError(e);
      setError({ code, message });
    } finally {
      setConnecting(false);
    }
  };

  useEffect(() => {
    if (!autoConnectPending || autoConnectRanRef.current) return;
    autoConnectRanRef.current = true;
    onAutoConnectHandled?.();
    void handleConnect();
  }, [autoConnectPending]);

  const handleCopyPublicKey = async () => {
    if (!keyInfo?.publicKey) return;
    try {
      await copyToClipboard(keyInfo.publicKey);
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch (e) {
      setKeyError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleConfirmRegenerate = async () => {
    setRegenerateConfirmVisible(false);
    setRegenerating(true);
    setKeyError(null);
    setRegenerateNotice(null);
    try {
      const info = await regenerateKey();
      setKeyInfo(info);
      setCopied(false);
      setRegenerateNotice('已重新生成密钥，请重新将上方公钥加入服务器 ~/.ssh/authorized_keys');
    } catch (e) {
      setKeyError(e instanceof Error ? e.message : String(e));
    } finally {
      setRegenerating(false);
    }
  };

  const handleTestSsh = async () => {
    const errs = validatePortalState(draft);
    const effectiveHost = draft.tunnel.sshHost.trim() || draft.direct.host.trim();
    if (errs['direct.host'] && !draft.tunnel.sshHost.trim()) {
      setTestResult({ ok: false, text: errs['direct.host']! });
      setError(null);
      return;
    }
    if (errs['tunnel.sshHost']) {
      setTestResult({ ok: false, text: errs['tunnel.sshHost']! });
      setError(null);
      return;
    }
    if (errs['tunnel.sshPort']) {
      setTestResult({ ok: false, text: errs['tunnel.sshPort']! });
      setError(null);
      return;
    }
    setTestingSsh(true);
    setTestResult(null);
    setError(null);
    try {
      const key = await probeHostKey({
        sshHost: effectiveHost,
        sshPort: draft.tunnel.sshPort,
      });
      setTestResult({
        ok: true,
        text: `探活成功 · ${key.algorithm}\n${key.fingerprintSha256}`,
      });
    } catch (e) {
      const { code, message } = normalizeError(e);
      setTestResult({ ok: false, text: `${errorMessageForCode(code)}（${message}）` });
    } finally {
      setTestingSsh(false);
    }
  };

  const tunnelEnabled = draft.tunnel.enabled;
  const isKeyAuth = draft.tunnel.authType === 'key';

  const card: React.ComponentProps<typeof View>['style'] = {
    backgroundColor: theme.card,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
  };

  const inputStyle = {
    backgroundColor: theme.input,
    color: theme.text,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: fs(15),
  };

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: theme.bg }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingBottom: 56, gap: 14 }}
        keyboardShouldPersistTaps="handled"
      >
        <View>
          <Text style={{ color: theme.text, fontSize: fs(24), fontWeight: '700' }}>DSH 门户</Text>
          <Text style={{ color: theme.sub, fontSize: fs(12), marginTop: 4 }}>
            连接服务器上的 DeepSeek Harness 界面
          </Text>
        </View>

        {/* 会话目标 pending 提示（非阻断）：深链/通知点击记录了目标但尚未连接，
            连接进入浏览页后自动打开对应会话。文案不限定来源（通知/外链深链均可）。
            短 id（≤12 字符）完整显示；超过阈值才截短加省略号。
            未传/为空时不渲染（旧测试兼容）。 */}
        {pendingSessionNotice ? (
          <View
            testID="pending-session-hint"
            nativeID="pending-session-hint"
            style={{
              backgroundColor: theme.card,
              borderColor: theme.accent,
              borderWidth: 1,
              borderRadius: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
          >
            <Text style={{ color: theme.text, fontSize: fs(12), lineHeight: 17 }}>
              已记录要打开的对话，连接后将自动打开
              {pendingSessionNotice.length > 12
                ? `（${pendingSessionNotice.slice(0, 12)}…）`
                : `（${pendingSessionNotice}）`}
            </Text>
          </View>
        ) : null}

        {/* 外观主题：跟随系统 / 白天 / 夜间（同时应用到 DSH 页面） */}
        <View style={[card, { paddingVertical: 12 }]}>
          <FieldLabel text="外观主题" c={theme} />
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => {
              const selected = draft.themeMode === mode;
              const label = mode === 'system' ? '跟随系统' : mode === 'light' ? '白天' : '夜间';
              return (
                <Pressable
                  key={mode}
                  testID={`theme-mode-${mode}`}
                  nativeID={`theme-mode-${mode}`}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected }}
                  onPress={() => onChangeDraft({ ...draft, themeMode: mode })}
                  style={{
                    flex: 1,
                    paddingVertical: 9,
                    borderRadius: 8,
                    alignItems: 'center',
                    backgroundColor: selected ? theme.accent : theme.card,
                    borderWidth: 1,
                    borderColor: selected ? theme.accent : theme.border,
                  }}>
                  <Text
                    style={{
                      color: selected ? '#ffffff' : theme.sub,
                      fontSize: fs(13),
                      fontWeight: '600',
                    }}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={{ color: theme.sub, fontSize: fs(11), marginTop: 8 }}>
            同时应用到 DSH 页面
          </Text>
        </View>

        {persistError ? (
          <Text style={{ color: theme.warn, fontSize: fs(12) }}>⚠ 配置保存失败：{persistError}</Text>
        ) : null}

        {error ? (
          <View style={[card, { borderColor: theme.danger, borderWidth: 1 }]}>
            <Text style={{ color: theme.danger, fontSize: fs(14), fontWeight: '700' }}>
              {error.message}
            </Text>
            <Text style={{ color: theme.sub, fontSize: fs(11), marginTop: 2 }}>
              错误码：{error.code}
            </Text>
          </View>
        ) : null}

        {/* 直连配置 */}
        <View style={card}>
          <FieldLabel text="服务器地址" c={theme} />
          <TextInput
            testID="server-host"
            nativeID="server-host"
            accessibilityLabel="服务器地址"
            style={inputStyle}
            value={draft.direct.host}
            placeholder="例如 dsh.example.com 或 192.168.1.10"
            placeholderTextColor={theme.sub}
            autoCapitalize="none"
            autoCorrect={false}
            editable={!connecting}
            onChangeText={(host) => setDirect({ host: host.replace(/\s+/g, '') })}
          />
          {touched && errors['direct.host'] ? <ErrorText message={errors['direct.host']} c={theme} /> : null}

          <View style={{ height: 12 }} />
          <FieldLabel text="服务器端口" c={theme} />
          <TextInput
            testID="server-port"
            nativeID="server-port"
            accessibilityLabel="服务器端口"
            style={inputStyle}
            value={String(draft.direct.port)}
            placeholder={String(DEFAULT_PORT)}
            placeholderTextColor={theme.sub}
            keyboardType="numeric"
            editable={!connecting}
            onChangeText={(text) => setDirect({ port: Number(text) || 0 })}
          />
          {touched && errors['direct.port'] ? <ErrorText message={errors['direct.port']} c={theme} /> : null}

          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
            <Switch
              testID="tunnel-switch"
              nativeID="tunnel-switch"
              accessibilityLabel="通过 SSH 隧道"
              accessibilityHint="开启后所有流量走 SSH 本地端口转发"
              value={tunnelEnabled}
              disabled={connecting}
              onValueChange={(enabled) => {
                const patch: Partial<PortalState['tunnel']> = { enabled };
                // 开启时：SSH 主机默认同服务器地址；远程主机仅保留 state 字段做向后兼容，连接时固定为默认 loopback（契约 §3.2）
                if (enabled && !draft.tunnel.sshHost.trim()) {
                  patch.sshHost = draft.direct.host.trim();
                }
                if (enabled && !draft.tunnel.remoteHost.trim()) {
                  patch.remoteHost = DEFAULT_REMOTE_HOST;
                }
                setTunnel(patch);
              }}
            />
            <Text style={{ color: theme.text, fontSize: fs(14), marginLeft: 10 }}>通过 SSH 隧道</Text>
          </View>
        </View>

        {/* SSH 配置 */}
        {tunnelEnabled ? (
          <View style={card}>
            <FieldLabel text="SSH 主机（留空 = 与服务器地址相同）" c={theme} />
            <TextInput
              testID="ssh-host"
              nativeID="ssh-host"
              accessibilityLabel="SSH 主机"
              style={inputStyle}
              value={draft.tunnel.sshHost}
              placeholder={draft.direct.host.trim() || '同服务器地址'}
              placeholderTextColor={theme.sub}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!connecting}
              onChangeText={(sshHost) => setTunnel({ sshHost: sshHost.replace(/\s+/g, '') })}
            />
            {touched && errors['tunnel.sshHost'] ? (
              <ErrorText message={errors['tunnel.sshHost']} c={theme} />
            ) : null}

            <View style={{ height: 12 }} />
            <FieldLabel text="SSH 端口" c={theme} />
            <TextInput
              testID="ssh-port"
              nativeID="ssh-port"
              accessibilityLabel="SSH 端口"
              style={inputStyle}
              value={String(draft.tunnel.sshPort)}
              placeholder={String(DEFAULT_SSH_PORT)}
              placeholderTextColor={theme.sub}
              keyboardType="numeric"
              editable={!connecting}
              onChangeText={(text) => setTunnel({ sshPort: Number(text) || 0 })}
            />
            {touched && errors['tunnel.sshPort'] ? (
              <ErrorText message={errors['tunnel.sshPort']} c={theme} />
            ) : null}

            <View style={{ height: 12 }} />
            <FieldLabel text="SSH 用户名" c={theme} />
            <TextInput
              testID="ssh-user"
              nativeID="ssh-user"
              accessibilityLabel="SSH 用户名"
              style={inputStyle}
              value={draft.tunnel.sshUser}
              placeholder="用户名"
              placeholderTextColor={theme.sub}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!connecting}
              onChangeText={(sshUser) => setTunnel({ sshUser })}
            />
            {touched && errors['tunnel.sshUser'] ? (
              <ErrorText message={errors['tunnel.sshUser']} c={theme} />
            ) : null}

            <View style={{ height: 12 }} />
            <FieldLabel text="认证方式" c={theme} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Pressable
                testID="auth-key"
                nativeID="auth-key"
                accessibilityRole="radio"
                accessibilityLabel="使用密钥认证"
                accessibilityState={{ selected: isKeyAuth }}
                disabled={connecting}
                onPress={() => setTunnel({ authType: 'key' })}
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  borderRadius: 8,
                  borderWidth: 2,
                  borderColor: isKeyAuth ? theme.accent : theme.border,
                  backgroundColor: isKeyAuth ? theme.card : theme.bg,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: isKeyAuth ? theme.accent : theme.sub, fontSize: fs(14), fontWeight: '600' }}>
                  密钥
                </Text>
              </Pressable>
              <Pressable
                testID="auth-password"
                nativeID="auth-password"
                accessibilityRole="radio"
                accessibilityLabel="使用密码认证"
                accessibilityState={{ selected: !isKeyAuth }}
                disabled={connecting}
                onPress={() => setTunnel({ authType: 'password' })}
                style={{
                  flex: 1,
                  paddingVertical: 8,
                  borderRadius: 8,
                  borderWidth: 2,
                  borderColor: !isKeyAuth ? theme.accent : theme.border,
                  backgroundColor: !isKeyAuth ? theme.card : theme.bg,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: !isKeyAuth ? theme.accent : theme.sub, fontSize: fs(14), fontWeight: '600' }}>
                  密码
                </Text>
              </Pressable>
            </View>

            {!isKeyAuth ? (
              <View style={{ marginTop: 12 }}>
                <FieldLabel text="SSH 密码" c={theme} />
                <TextInput
                  testID="password-input"
                  nativeID="password-input"
                  accessibilityLabel="SSH 密码"
                  style={inputStyle}
                  value={secrets.password}
                  placeholder="输入密码"
                  placeholderTextColor={theme.sub}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!connecting}
                  onChangeText={(password) => onChangeSecrets({ ...secrets, password })}
                />
              </View>
            ) : (
              <View
                testID="app-key-card"
                style={{
                  marginTop: 12,
                  backgroundColor: theme.bg,
                  borderColor: theme.border,
                  borderWidth: 1,
                  borderRadius: 8,
                  padding: 12,
                }}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ color: theme.text, fontSize: fs(13), fontWeight: '700' }}>本机公钥</Text>
                  {keyInfo?.algorithm ? (
                    <Text testID="app-key-algorithm" style={{ color: theme.accent, fontSize: fs(12), fontWeight: '600' }}>
                      {keyInfo.algorithm}
                    </Text>
                  ) : null}
                </View>

                {keyLoading ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8, gap: 8 }}>
                    <ActivityIndicator size="small" color={theme.accent} />
                    <Text style={{ color: theme.sub, fontSize: fs(12) }}>正在加载本机公钥…</Text>
                  </View>
                ) : keyError ? (
                  <Text testID="app-key-error" style={{ color: theme.danger, fontSize: fs(12), marginTop: 8 }}>
                    本机公钥获取失败：{keyError}（可切换为密码认证）
                  </Text>
                ) : keyInfo ? (
                  <View style={{ marginTop: 8, gap: 8 }}>
                    <Text
                      testID="app-key-fingerprint"
                      selectable
                      style={{
                        color: theme.sub,
                        fontSize: fs(11),
                        fontFamily: Platform.OS === 'web' ? undefined : 'monospace',
                      }}
                    >
                      {keyInfo.fingerprintSha256.startsWith('SHA256:')
                        ? keyInfo.fingerprintSha256
                        : `SHA256:${keyInfo.fingerprintSha256}`}
                    </Text>
                    <Text
                      testID="app-key-public"
                      selectable
                      style={{
                        color: theme.text,
                        fontSize: fs(11),
                        fontFamily: Platform.OS === 'web' ? undefined : 'monospace',
                        backgroundColor: theme.input,
                        borderColor: theme.border,
                        borderWidth: 1,
                        borderRadius: 6,
                        padding: 8,
                      }}
                    >
                      {keyInfo.publicKey}
                    </Text>
                    <Text testID="app-key-hint" style={{ color: theme.sub, fontSize: fs(11), lineHeight: 16 }}>
                      {'把公钥加入服务器 ~/.ssh/authorized_keys 后即可连接；建议加 restrict,port-forwarding,permitopen="127.0.0.1:3080"'}
                    </Text>
                    {regenerateNotice ? (
                      <Text testID="regenerate-notice" style={{ color: theme.warn, fontSize: fs(12) }}>
                        {regenerateNotice}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                      <Pressable
                        testID="copy-public-key-button"
                        nativeID="copy-public-key-button"
                        accessibilityRole="button"
                        accessibilityLabel="复制公钥"
                        disabled={connecting || regenerating}
                        onPress={handleCopyPublicKey}
                        style={{
                          flex: 1,
                          backgroundColor: copied ? theme.ok : theme.accent,
                          paddingVertical: 8,
                          borderRadius: 8,
                          alignItems: 'center',
                        }}
                      >
                        <Text style={{ color: '#fff', fontSize: fs(13), fontWeight: '600' }}>
                          {copied ? '已复制' : '复制公钥'}
                        </Text>
                      </Pressable>
                      <Pressable
                        testID="regenerate-key-button"
                        nativeID="regenerate-key-button"
                        accessibilityRole="button"
                        accessibilityLabel="重新生成"
                        disabled={connecting || regenerating}
                        onPress={() => setRegenerateConfirmVisible(true)}
                        style={{
                          flex: 1,
                          backgroundColor: theme.card,
                          borderWidth: 1,
                          borderColor: theme.border,
                          paddingVertical: 8,
                          borderRadius: 8,
                          alignItems: 'center',
                        }}
                      >
                        <Text style={{ color: theme.text, fontSize: fs(13), fontWeight: '600' }}>
                          {regenerating ? '生成中…' : '重新生成'}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </View>
            )}

            <Pressable
              testID="remember-secrets"
              nativeID="remember-secrets"
              accessibilityRole="checkbox"
              accessibilityLabel="记住秘密"
              accessibilityState={{ checked: draft.rememberSecrets }}
              accessibilityHint="勾选后将加密保存密码或私钥"
              disabled={connecting}
              onPress={() => onChangeDraft({ ...draft, rememberSecrets: !draft.rememberSecrets })}
              style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}
            >
              <View
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 4,
                  borderWidth: 1.5,
                  borderColor: draft.rememberSecrets ? theme.accent : theme.border,
                  backgroundColor: draft.rememberSecrets ? theme.accent : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {draft.rememberSecrets ? <Text style={{ color: '#fff', fontSize: 14 }}>✓</Text> : null}
              </View>
              <Text style={{ color: theme.text, fontSize: fs(14), marginLeft: 10 }}>记住秘密</Text>
            </Pressable>
          </View>
        ) : null}

        {/* DSH 事件通知卡片（连接设置区附近；未传 notificationPanel 时不渲染，保持兼容） */}
        {notificationPanel ? (
          <NotificationsCard
            themeMode={draft.themeMode}
            notifications={notificationPanel.notifications}
            listenerGranted={notificationPanel.listenerGranted}
            available={notificationPanel.available}
            error={notificationPanel.error}
            onOpenListenerSettings={notificationPanel.onOpenListenerSettings}
            onClear={notificationPanel.onClear}
            onOpenNotification={notificationPanel.onOpenNotification}
          />
        ) : null}

        {/* 高级项 */}
        <Pressable
          testID="advanced-toggle"
          nativeID="advanced-toggle"
          accessibilityRole="button"
          accessibilityLabel="高级选项"
          accessibilityState={{ expanded: advanced }}
          onPress={() => setAdvanced(!advanced)}
          style={[card, { paddingVertical: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}
        >
          <Text style={{ color: theme.text, fontSize: fs(14), fontWeight: '600' }}>高级选项</Text>
          <Text style={{ color: theme.sub, fontSize: fs(12) }}>{advanced ? '▲ 收起' : '▼ 展开'}</Text>
        </Pressable>

        {advanced ? (
          <View style={card}>
            <Text style={{ color: theme.sub, fontSize: fs(12), marginBottom: 10 }}>
              远程主机：固定 {DEFAULT_REMOTE_HOST}（仅允许 loopback，见架构契约 §3.2）
            </Text>
            <FieldLabel text="远程端口" c={theme} />
            <TextInput
              testID="remote-port"
              nativeID="remote-port"
              accessibilityLabel="远程端口"
              style={inputStyle}
              value={String(draft.tunnel.remotePort)}
              placeholder={String(DEFAULT_PORT)}
              placeholderTextColor={theme.sub}
              keyboardType="numeric"
              editable={!connecting}
              onChangeText={(text) => setTunnel({ remotePort: Number(text) || 0 })}
            />
            {touched && errors['tunnel.remotePort'] ? (
              <ErrorText message={errors['tunnel.remotePort']} c={theme} />
            ) : null}

            <View style={{ height: 12 }} />
            <FieldLabel text="本地端口（0=自动）" c={theme} />
            <TextInput
              testID="local-port"
              nativeID="local-port"
              accessibilityLabel="本地端口"
              style={inputStyle}
              value={String(draft.tunnel.localPort)}
              placeholder="0"
              placeholderTextColor={theme.sub}
              keyboardType="numeric"
              editable={!connecting}
              onChangeText={(text) => setTunnel({ localPort: Number(text) || 0 })}
            />
            {touched && errors['tunnel.localPort'] ? (
              <ErrorText message={errors['tunnel.localPort']} c={theme} />
            ) : null}
            {draft.tunnel.localPort === 0 ? (
              <Text
                testID="local-port-zero-hint"
                style={{ color: theme.warn, fontSize: fs(12), marginTop: 6 }}
              >
                自动分配端口会导致每次启动需重新登录（Cookie 与端口绑定）。推荐默认值（同远程端口）。
              </Text>
            ) : null}

            <View style={{ height: 12 }} />
            <FieldLabel text={`文字缩放（${draft.textZoom}%，${MIN_TEXT_ZOOM}–${MAX_TEXT_ZOOM}）`} c={theme} />
            <TextInput
              testID="text-zoom"
              nativeID="text-zoom"
              accessibilityLabel="文字缩放百分比"
              style={inputStyle}
              value={String(draft.textZoom)}
              placeholder="100"
              placeholderTextColor={theme.sub}
              keyboardType="numeric"
              editable={!connecting}
              onChangeText={(text) => {
                const n = Number(text) || 0;
                onChangeDraft({ ...draft, textZoom: n });
              }}
            />
            {touched && errors['textZoom'] ? <ErrorText message={errors['textZoom']} c={theme} /> : null}

            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
              <Switch
                testID="auto-connect-switch"
                nativeID="auto-connect-switch"
                accessibilityLabel="启动时自动连接"
                value={Boolean(draft.autoConnect)}
                disabled={connecting}
                onValueChange={(autoConnect) => onChangeDraft({ ...draft, autoConnect })}
              />
              <Text style={{ color: theme.text, fontSize: fs(14), marginLeft: 10 }}>启动时自动连接</Text>
            </View>
          </View>
        ) : null}

        {testResult ? (
          <View
            style={[
              card,
              { borderColor: testResult.ok ? theme.ok : theme.danger, alignSelf: 'stretch' },
            ]}
          >
            <Text style={{ color: testResult.ok ? theme.ok : theme.danger, fontSize: fs(12), fontWeight: '600' }}>
              {testResult.ok ? '测试 SSH' : '测试 SSH 失败'}
            </Text>
            <Text style={{ color: theme.text, fontSize: fs(12), marginTop: 6, fontFamily: Platform.OS === 'web' ? undefined : 'monospace' }}>
              {testResult.text}
            </Text>
          </View>
        ) : null}

        {hasErrors && touched ? (
          <Text style={{ color: theme.danger, fontSize: fs(12) }}>
            {Object.values(errors).slice(0, 1)[0]}
          </Text>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          <Pressable
            testID="connect-button"
            nativeID="connect-button"
            accessibilityRole="button"
            accessibilityLabel="连接"
            disabled={connecting}
            onPress={handleConnect}
            style={{
              flex: 1,
              backgroundColor: connecting ? theme.disabled : theme.accent,
              paddingVertical: 14,
              borderRadius: 10,
              alignItems: 'center',
              flexDirection: 'row',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            {connecting ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : null}
            <Text style={{ color: '#fff', fontSize: fs(16), fontWeight: '700' }}>
              {connecting ? '连接中…' : '连接'}
            </Text>
          </Pressable>
          <Pressable
            testID="test-ssh-button"
            nativeID="test-ssh-button"
            accessibilityRole="button"
            accessibilityLabel="测试 SSH 连接"
            disabled={connecting || testingSsh}
            onPress={handleTestSsh}
            style={{
              flex: 1,
              backgroundColor: theme.card,
              borderWidth: 1.5,
              borderColor: theme.accent,
              paddingVertical: 14,
              borderRadius: 10,
              alignItems: 'center',
            }}
          >
            <Text style={{ color: theme.accent, fontSize: fs(15), fontWeight: '700' }}>
              {testingSsh ? '测试中…' : '测试 SSH'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>

      <Modal visible={regenerateConfirmVisible} transparent animationType="fade">
        <View
          testID="regenerate-confirm-modal"
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.55)',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <View style={[card, { padding: 18 }]}>
            <Text style={{ color: theme.text, fontSize: fs(17), fontWeight: '700' }}>重新生成密钥</Text>
            <Text style={{ color: theme.sub, fontSize: fs(13), marginTop: 10, lineHeight: 19 }}>
              重新生成后旧公钥将失效，需重新把新公钥加入服务器 ~/.ssh/authorized_keys。确定要重新生成吗？
            </Text>
            <View style={{ marginTop: 16, gap: 10 }}>
              <Pressable
                testID="regenerate-confirm-button"
                nativeID="regenerate-confirm-button"
                accessibilityRole="button"
                accessibilityLabel="确认重新生成"
                onPress={handleConfirmRegenerate}
                style={{
                  backgroundColor: theme.danger,
                  paddingVertical: 12,
                  borderRadius: 10,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>确认重新生成</Text>
              </Pressable>
              <Pressable
                testID="regenerate-cancel-button"
                nativeID="regenerate-cancel-button"
                accessibilityRole="button"
                accessibilityLabel="取消"
                onPress={() => setRegenerateConfirmVisible(false)}
                style={{
                  backgroundColor: theme.card,
                  borderWidth: 1,
                  borderColor: theme.border,
                  paddingVertical: 12,
                  borderRadius: 10,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: theme.sub, fontWeight: '700' }}>取消</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}
