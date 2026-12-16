/**
 * DSH 事件通知卡片（连接页）：权限状态、错误、最近通知列表与清空入口。
 * 暗/亮色板与连接页一致（useColorScheme + resolveSchemeForMode 取色）。
 */
import React from 'react';
import { Pressable, Text, useColorScheme, View } from 'react-native';
import { ThemeMode } from '../state/types';
import { resolveSchemeForMode } from '../lib/theme';
import {
  DshNotificationRecord,
  notificationDegradedLabel,
  notificationDisplayText,
  notificationEventLabel,
  notificationMetaLine,
} from '../lib/notifications';
import { isValidSessionId } from '../lib/sessionDeepLink';

export interface NotificationsCardProps {
  themeMode: ThemeMode;
  notifications: DshNotificationRecord[];
  listenerGranted: boolean | null;
  available: boolean;
  error: string | null;
  onOpenListenerSettings: () => void;
  onClear: () => void;
  /** 提供时，带合法 session 的列表项显示「打开对话」按钮。 */
  onOpenNotification?: (record: DshNotificationRecord) => void;
}

const DARK = {
  bg: '#0b0f14',
  card: '#151c24',
  border: '#2a3542',
  text: '#e8edf3',
  sub: '#9aa7b5',
  accent: '#4da6ff',
  danger: '#ff6464',
  ok: '#4ade80',
  warn: '#fbbf24',
};

const LIGHT = {
  bg: '#f2f5f9',
  card: '#ffffff',
  border: '#d7dee6',
  text: '#1a2330',
  sub: '#5c6b7d',
  accent: '#0b6bcb',
  danger: '#d92d20',
  ok: '#1a7f37',
  warn: '#b45309',
};

/** 列表最多显示最近 10 条（merge 已按时间降序）。 */
const MAX_VISIBLE_ITEMS = 10;

export default function NotificationsCard({
  themeMode,
  notifications,
  listenerGranted,
  available,
  error,
  onOpenListenerSettings,
  onClear,
  onOpenNotification,
}: NotificationsCardProps) {
  const osScheme = useColorScheme();
  const isDark = resolveSchemeForMode(themeMode, osScheme) === 'dark';
  const c = isDark ? DARK : LIGHT;

  const list = Array.isArray(notifications) ? notifications : [];
  const visible = list.slice(0, MAX_VISIBLE_ITEMS);

  return (
    <View
      testID="notifications-card"
      nativeID="notifications-card"
      style={{
        backgroundColor: c.card,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 10,
        padding: 14,
      }}
    >
      <Text style={{ color: c.text, fontSize: 15, fontWeight: '700' }}>DSH 通知</Text>

      {!available ? (
        <Text
          testID="notifications-unavailable"
          style={{ color: c.sub, fontSize: 12, marginTop: 8, lineHeight: 17 }}
        >
          原生通知模块不可用：无法读取 DSH 事件通知
        </Text>
      ) : (
        <>
          {/* 通知使用权状态 */}
          {listenerGranted === false ? (
            <View style={{ marginTop: 8, gap: 8 }}>
              <Text
                testID="notifications-not-granted"
                style={{ color: c.warn, fontSize: 12, fontWeight: '700', lineHeight: 17 }}
              >
                通知使用权未授予，无法读取 DSH 事件通知
              </Text>
              <Pressable
                testID="notifications-grant-btn"
                nativeID="notifications-grant-btn"
                accessibilityRole="button"
                accessibilityLabel="去授权"
                onPress={onOpenListenerSettings}
                style={{
                  backgroundColor: c.accent,
                  paddingVertical: 8,
                  borderRadius: 8,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>去授权</Text>
              </Pressable>
            </View>
          ) : (
            <Text
              testID="notifications-status"
              style={{
                color: listenerGranted === true ? c.ok : c.sub,
                fontSize: 12,
                marginTop: 8,
              }}
            >
              {listenerGranted === true ? '通知使用权已授予' : '正在检查通知使用权…'}
            </Text>
          )}

          {error ? (
            <Text
              testID="notifications-error"
              style={{ color: c.danger, fontSize: 12, marginTop: 6, lineHeight: 17 }}
            >
              {error}
            </Text>
          ) : null}

          {/* 通知列表（最多 10 条） */}
          {visible.length === 0 ? (
            <Text testID="notifications-empty" style={{ color: c.sub, fontSize: 12, marginTop: 8 }}>
              暂无通知
            </Text>
          ) : (
            <View style={{ marginTop: 8, gap: 8 }}>
              {visible.map((record) => {
                const label = notificationEventLabel(record.structured?.event);
                const display = notificationDisplayText(record);
                const meta = notificationMetaLine(record);
                // 仅当回调提供且 structured.session 合法时显示「打开对话」按钮
                const session = record.structured?.session;
                const canOpenSession =
                  typeof onOpenNotification === 'function' && isValidSessionId(session);
                return (
                  <View
                    key={record.id}
                    testID="notification-item"
                    nativeID={`notification-item-${record.id}`}
                    accessibilityLabel={`${label}：${display}`}
                    style={{
                      backgroundColor: c.bg,
                      borderColor: c.border,
                      borderWidth: 1,
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <Text style={{ color: c.accent, fontSize: 12, fontWeight: '700' }}>
                      {label}
                    </Text>
                    <Text numberOfLines={3} style={{ color: c.text, fontSize: 13, marginTop: 2, lineHeight: 18 }}>
                      {display}
                    </Text>
                    {record.structured ? (
                      meta ? (
                        <Text
                          numberOfLines={2}
                          style={{ color: c.sub, fontSize: 11, marginTop: 4, lineHeight: 15 }}
                        >
                          {meta}
                        </Text>
                      ) : null
                    ) : (
                      <Text
                        testID="notification-degraded"
                        style={{ color: c.sub, fontSize: 11, marginTop: 4 }}
                      >
                        {notificationDegradedLabel(record.degradedReason)}
                      </Text>
                    )}
                    {canOpenSession ? (
                      <Pressable
                        testID="notification-open-btn"
                        nativeID={`notification-open-${record.id}`}
                        accessibilityRole="button"
                        accessibilityLabel="打开对话"
                        onPress={() => onOpenNotification(record)}
                        style={{
                          alignSelf: 'flex-start',
                          marginTop: 8,
                          backgroundColor: c.accent,
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 8,
                        }}
                      >
                        <Text style={{ color: '#fff', fontSize: 12, fontWeight: '600' }}>
                          打开对话
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}

          {/* 清空入口：有通知时显示 */}
          {list.length > 0 ? (
            <Pressable
              testID="notifications-clear"
              nativeID="notifications-clear"
              accessibilityRole="button"
              accessibilityLabel="清空通知"
              onPress={onClear}
              style={{
                backgroundColor: c.card,
                borderWidth: 1,
                borderColor: c.border,
                paddingVertical: 8,
                borderRadius: 8,
                alignItems: 'center',
                marginTop: 8,
              }}
            >
              <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>清空通知</Text>
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
}