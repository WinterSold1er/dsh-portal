/**
 * NotificationsCard 组件测试：各状态（不可用/未授权/已授权/未知/error/
 * 空列表/列表截断/降级标签/去授权与清空回调）与暗/亮主题取色。
 *
 * react-test-renderer 对同一 testID 会同时匹配组合组件与宿主节点，
 * 计数/取词一律先过滤宿主节点（typeof type === 'string'）；
 * 点击操作取带 onPress 的节点。渲染环境 useColorScheme()='light'。
 */
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import NotificationsCard, { NotificationsCardProps } from '../../src/components/NotificationsCard';
import { DshNotificationRecord } from '../../src/lib/notifications';

const activeTrees: renderer.ReactTestRenderer[] = [];
afterEach(() => {
  while (activeTrees.length) {
    try {
      act(() => {
        activeTrees.pop()!.unmount();
      });
    } catch {
      /* 已卸载则忽略 */
    }
  }
});

function rec(id: string, postTime: number, overrides: Partial<DshNotificationRecord> = {}): DshNotificationRecord {
  return {
    id,
    key: `key-${id}`,
    packageName: 'com.wintersold1er.dshportal',
    channelId: 'dsh_events',
    notificationId: 1,
    postTime,
    receivedAt: postTime,
    title: null,
    text: null,
    bigText: null,
    structured: { v: 1, event: 'turn-complete', session: `session-${id}` },
    degradedReason: null,
    ...overrides,
  };
}

function renderCard(props: Partial<NotificationsCardProps> = {}) {
  const onOpenListenerSettings = jest.fn();
  const onClear = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <NotificationsCard
        themeMode="system"
        notifications={[]}
        listenerGranted={null}
        available={true}
        error={null}
        onOpenListenerSettings={onOpenListenerSettings}
        onClear={onClear}
        {...props}
      />,
    );
  });
  activeTrees.push(tree);
  return { tree, onOpenListenerSettings, onClear };
}

// ── 查询辅助：宿主节点过滤 / 文本提取 / 点击 ──

function flattenChildren(children: unknown): string {
  if (typeof children === 'string') return children;
  if (typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(flattenChildren).join('');
  if (React.isValidElement(children)) {
    return flattenChildren((children.props as { children?: unknown }).children);
  }
  return '';
}

function hostNodes(tree: renderer.ReactTestRenderer, testID: string): renderer.ReactTestInstance[] {
  return tree.root
    .findAllByProps({ testID })
    .filter((n) => typeof n.type === 'string');
}

function textOf(tree: renderer.ReactTestRenderer, testID: string): string {
  return hostNodes(tree, testID)
    .map((n) => flattenChildren(n.props.children))
    .join('');
}

function countOf(tree: renderer.ReactTestRenderer, testID: string): number {
  return hostNodes(tree, testID).length;
}

function pressNode(tree: renderer.ReactTestRenderer, testID: string): void {
  const nodes = tree.root.findAllByProps({ testID });
  const pressable = nodes.find((n) => typeof n.props.onPress === 'function');
  if (!pressable) throw new Error(`未找到 testID=${testID} 的可点击节点`);
  act(() => {
    (pressable.props as { onPress: () => void }).onPress();
  });
}

function pressNativeID(tree: renderer.ReactTestRenderer, nativeID: string): void {
  const nodes = tree.root.findAllByProps({ nativeID });
  const pressable = nodes.find((n) => typeof n.props.onPress === 'function');
  if (!pressable) throw new Error(`未找到 nativeID=${nativeID} 的可点击节点`);
  act(() => {
    (pressable.props as { onPress: () => void }).onPress();
  });
}

describe('NotificationsCard — 权限与可用性状态', () => {
  it('available=false：显示模块不可用提示，无权限操作入口', () => {
    const { tree } = renderCard({ available: false });
    expect(countOf(tree, 'notifications-unavailable')).toBe(1);
    expect(textOf(tree, 'notifications-unavailable')).toContain('原生通知模块不可用');
    expect(countOf(tree, 'notifications-grant-btn')).toBe(0);
    expect(countOf(tree, 'notifications-status')).toBe(0);
    expect(countOf(tree, 'notifications-clear')).toBe(0);
  });

  it('listenerGranted=false：醒目提示 + 「去授权」按钮调用 onOpenListenerSettings', () => {
    const { tree, onOpenListenerSettings } = renderCard({ listenerGranted: false });
    expect(textOf(tree, 'notifications-not-granted')).toBe(
      '通知使用权未授予，无法读取 DSH 事件通知',
    );
    expect(countOf(tree, 'notifications-grant-btn')).toBe(1);
    pressNode(tree, 'notifications-grant-btn');
    expect(onOpenListenerSettings).toHaveBeenCalledTimes(1);
    // 未授权且列表为空时不显示清空按钮
    expect(countOf(tree, 'notifications-clear')).toBe(0);
  });

  it('listenerGranted=true：显示「通知使用权已授予」（testID notifications-status）', () => {
    const { tree } = renderCard({ listenerGranted: true });
    expect(textOf(tree, 'notifications-status')).toBe('通知使用权已授予');
    expect(countOf(tree, 'notifications-grant-btn')).toBe(0);
  });

  it('listenerGranted=null：显示检查中/未知状态', () => {
    const { tree } = renderCard({ listenerGranted: null });
    expect(textOf(tree, 'notifications-status')).toBe('正在检查通知使用权…');
  });

  it('error 非空：显示错误文本（testID notifications-error）', () => {
    const { tree } = renderCard({ listenerGranted: true, error: '清空失败' });
    expect(textOf(tree, 'notifications-error')).toBe('清空失败');
  });
});

describe('NotificationsCard — 列表', () => {
  it('空列表：显示「暂无通知」，无清空按钮', () => {
    const { tree } = renderCard({ listenerGranted: true, notifications: [] });
    expect(textOf(tree, 'notifications-empty')).toBe('暂无通知');
    expect(countOf(tree, 'notification-item')).toBe(0);
    expect(countOf(tree, 'notifications-clear')).toBe(0);
  });

  it('最多显示最近 10 条：事件中文标签、显示文本、结构化元信息', () => {
    const notifications: DshNotificationRecord[] = [];
    for (let i = 0; i < 12; i++) {
      notifications.push(
        rec(`id-${i}`, 1000 - i, {
          text: `摘要 ${i}`,
          structured: {
            v: 1,
            event: 'needs-approval',
            session: `session-${i}`,
            turn: String(i + 1),
            reason: 'tool',
            time: '2026-12-14T16:00:00.000Z',
          },
        }),
      );
    }
    const { tree } = renderCard({ listenerGranted: true, notifications });
    expect(countOf(tree, 'notification-item')).toBe(10);
    const text = textOf(tree, 'notification-item');
    expect(text).toContain('需要审批'); // 事件中文标签
    expect(text).toContain('摘要 0'); // 第一条显示文本
    expect(text).toContain('session-0 · 第 1 轮 · tool · 2026-12-14T16:00:00.000Z');
    expect(text).not.toContain('摘要 11'); // 第 12 条被截断
  });

  it('structured 为 null：no_subtext → 「无结构化数据」；其他 → 「通知内容无法解析」', () => {
    const { tree } = renderCard({
      listenerGranted: true,
      notifications: [
        rec('a', 300, { structured: null, degradedReason: 'no_subtext', title: 'DSH · 事件' }),
        rec('b', 200, { structured: null, degradedReason: 'invalid_json', title: 'DSH · 事件' }),
      ],
    });
    const degraded = hostNodes(tree, 'notification-degraded');
    expect(degraded.length).toBe(2);
    expect(flattenChildren(degraded[0].props.children)).toBe('无结构化数据');
    expect(flattenChildren(degraded[1].props.children)).toBe('通知内容无法解析');
  });

  it('有通知：「清空通知」按钮调用 onClear', () => {
    const { tree, onClear } = renderCard({
      listenerGranted: true,
      notifications: [rec('a', 100)],
    });
    expect(countOf(tree, 'notifications-clear')).toBe(1);
    pressNode(tree, 'notifications-clear');
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationsCard — 主题', () => {
  function cardBackground(tree: renderer.ReactTestRenderer): unknown {
    const card = tree.root.findAllByProps({ testID: 'notifications-card' })[0];
    const style = Array.isArray(card.props.style) ? card.props.style : [card.props.style];
    const box = style.find(
      (s) => s && typeof s === 'object' && 'backgroundColor' in (s as object),
    ) as Record<string, unknown>;
    return box.backgroundColor;
  }

  it('themeMode=dark：使用暗色色板（与连接页 DARK 一致）', () => {
    const { tree } = renderCard({ themeMode: 'dark' });
    expect(cardBackground(tree)).toBe('#151c24');
  });

  it('themeMode=light：使用亮色色板', () => {
    const { tree } = renderCard({ themeMode: 'light' });
    expect(cardBackground(tree)).toBe('#ffffff');
  });
});

describe('NotificationsCard — 打开对话入口', () => {
  it('提供回调且 session 合法：每项显示「打开对话」按钮（nativeID 对应 record id），点击回传该 record', () => {
    const onOpenNotification = jest.fn();
    const r1 = rec('a', 2000);
    const r2 = rec('b', 1000);
    const { tree } = renderCard({
      notifications: [r1, r2],
      onOpenNotification,
    });
    expect(countOf(tree, 'notification-open-btn')).toBe(2);
    expect(textOf(tree, 'notification-open-btn')).toContain('打开对话');
    // 原 item testID/nativeID 保留
    expect(countOf(tree, 'notification-item')).toBe(2);
    const openNodes = hostNodes(tree, 'notification-open-btn');
    expect(openNodes.map((n) => n.props.nativeID).sort()).toEqual([
      'notification-open-a',
      'notification-open-b',
    ]);
    pressNativeID(tree, 'notification-open-b');
    expect(onOpenNotification).toHaveBeenCalledTimes(1);
    expect(onOpenNotification).toHaveBeenCalledWith(r2);
    pressNativeID(tree, 'notification-open-a');
    expect(onOpenNotification).toHaveBeenCalledTimes(2);
    expect(onOpenNotification).toHaveBeenLastCalledWith(r1);
  });

  it('record 无 session 或 session 非法：不显示按钮（降级提示保留）', () => {
    const onOpenNotification = jest.fn();
    const noSession = rec('a', 2000, { structured: { v: 1, event: 'turn-complete' } });
    const badSession = rec('b', 1500, {
      structured: { v: 1, event: 'turn-complete', session: 'has space' },
    });
    const degraded = rec('c', 1000, { structured: null, degradedReason: 'no_subtext' });
    const { tree } = renderCard({
      notifications: [noSession, badSession, degraded],
      onOpenNotification,
    });
    expect(countOf(tree, 'notification-open-btn')).toBe(0);
    expect(countOf(tree, 'notification-item')).toBe(3);
    expect(countOf(tree, 'notification-degraded')).toBe(1); // 降级提示保留
  });

  it('未提供回调：即使 session 合法也不显示按钮（向后兼容）', () => {
    const { tree } = renderCard({ notifications: [rec('a', 2000)] });
    expect(countOf(tree, 'notification-open-btn')).toBe(0);
    expect(countOf(tree, 'notification-item')).toBe(1);
    expect(textOf(tree, 'notification-item')).toContain('回合完成');
  });
});
