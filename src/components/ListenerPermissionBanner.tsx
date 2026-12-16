/**
 * 通知使用权失效横幅（App 顶层，连接页/浏览页都可见）。
 * 仅在原生模块可用且前台复查发现权限未授予/被回收时显示，引导重新授权。
 */
import React from 'react';
import { Pressable, Text, useColorScheme, View } from 'react-native';
import { ThemeMode } from '../state/types';
import { resolveSchemeForMode } from '../lib/theme';

export interface ListenerPermissionBannerProps {
  themeMode: ThemeMode;
  listenerGranted: boolean | null;
  available: boolean;
  onOpenListenerSettings: () => void;
}

const DARK = {
  card: '#151c24',
  text: '#e8edf3',
  danger: '#ff6464',
};

const LIGHT = {
  card: '#ffffff',
  text: '#1a2330',
  danger: '#d92d20',
};

export default function ListenerPermissionBanner({
  themeMode,
  listenerGranted,
  available,
  onOpenListenerSettings,
}: ListenerPermissionBannerProps) {
  const osScheme = useColorScheme();
  const isDark = resolveSchemeForMode(themeMode, osScheme) === 'dark';
  const c = isDark ? DARK : LIGHT;

  // 其他情况（模块不可用 / 已授予 / 尚未知）一律不显示。
  if (!available || listenerGranted !== false) return null;

  return (
    <View
      testID="notification-permission-banner"
      nativeID="notification-permission-banner"
      style={{
        marginHorizontal: 14,
        marginTop: 8,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: c.danger,
        backgroundColor: c.card,
        paddingHorizontal: 12,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <Text style={{ flex: 1, color: c.text, fontSize: 12, lineHeight: 17 }}>
        通知使用权已失效或未授予，无法读取 DSH 通知
      </Text>
      <Pressable
        testID="notification-permission-grant"
        nativeID="notification-permission-grant"
        accessibilityRole="button"
        accessibilityLabel="重新授权"
        onPress={onOpenListenerSettings}
        style={{
          backgroundColor: c.danger,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 8,
        }}
      >
        <Text style={{ color: '#fff', fontSize: 12, fontWeight: '600' }}>重新授权</Text>
      </Pressable>
    </View>
  );
}