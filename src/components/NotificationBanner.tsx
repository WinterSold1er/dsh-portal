/**
 * 实时通知横幅（App 顶层）：展示最新一条实时收到的 DSH 事件通知。
 * needs-input / needs-approval 以警示色加粗边框视觉强调。
 */
import React from 'react';
import { Pressable, Text, useColorScheme, View } from 'react-native';
import { ThemeMode } from '../state/types';
import { resolveSchemeForMode } from '../lib/theme';
import {
  DshNotificationRecord,
  notificationDisplayText,
  notificationEventLabel,
} from '../lib/notifications';

export interface NotificationBannerProps {
  themeMode: ThemeMode;
  notification: DshNotificationRecord;
  onDismiss: () => void;
  /** 提供时显示「打开对话」按钮（调用方保证 notification 带合法 session）。 */
  onOpen?: () => void;
}

const DARK = {
  card: '#151c24',
  border: '#2a3542',
  text: '#e8edf3',
  accent: '#4da6ff',
  warn: '#fbbf24',
};

const LIGHT = {
  card: '#ffffff',
  border: '#d7dee6',
  text: '#1a2330',
  accent: '#0b6bcb',
  warn: '#b45309',
};

export default function NotificationBanner({
  themeMode,
  notification,
  onDismiss,
  onOpen,
}: NotificationBannerProps) {
  const osScheme = useColorScheme();
  const isDark = resolveSchemeForMode(themeMode, osScheme) === 'dark';
  const c = isDark ? DARK : LIGHT;

  const event = notification?.structured?.event;
  const urgent = event === 'needs-input' || event === 'needs-approval';
  const label = notificationEventLabel(event);
  const display = notificationDisplayText(notification);

  return (
    <View
      testID="notification-banner"
      nativeID="notification-banner"
      accessibilityLabel={`DSH 通知：${label}，${display}`}
      style={{
        marginHorizontal: 14,
        marginTop: 8,
        borderRadius: 10,
        borderWidth: urgent ? 2 : 1,
        borderColor: urgent ? c.warn : c.accent,
        backgroundColor: c.card,
        paddingHorizontal: 12,
        paddingVertical: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text style={{ color: urgent ? c.warn : c.accent, fontSize: 12, fontWeight: '700' }}>
          {label}
        </Text>
        <Text numberOfLines={2} style={{ color: c.text, fontSize: 13, marginTop: 2, lineHeight: 18 }}>
          {display}
        </Text>
      </View>
      <View style={{ gap: 6 }}>
        {onOpen ? (
          <Pressable
            testID="notification-banner-open"
            nativeID="notification-banner-open"
            accessibilityRole="button"
            accessibilityLabel="打开对话"
            onPress={onOpen}
            style={{
              backgroundColor: c.accent,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 8,
            }}
          >
            <Text style={{ color: '#fff', fontSize: 12, fontWeight: '600' }}>打开对话</Text>
          </Pressable>
        ) : null}
        <Pressable
          testID="notification-banner-dismiss"
          nativeID="notification-banner-dismiss"
          accessibilityRole="button"
          accessibilityLabel="知道了"
          onPress={onDismiss}
          style={
            onOpen
              ? {
                  // 有「打开对话」主按钮时，dismiss 降为次要样式
                  backgroundColor: c.card,
                  borderWidth: 1,
                  borderColor: c.border,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 8,
                }
              : {
                  backgroundColor: c.accent,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 8,
                }
          }
        >
          <Text
            style={{ color: onOpen ? c.text : '#fff', fontSize: 12, fontWeight: '600' }}
          >
            知道了
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
