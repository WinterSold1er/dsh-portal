/**
 * NotificationBanner 组件测试：显示事件标签与文本、「知道了」关闭回调、
 * needs-input/needs-approval 视觉强调（警示色边框）、显示文本兜底、暗色主题。
 * testID 计数过滤宿主节点；文本经 toJSON 树遍历。
 */
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import NotificationBanner from '../../src/components/NotificationBanner';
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

function rec(overrides: Partial<DshNotificationRecord> = {}): DshNotificationRecord {
  return {
    id: 'n1',
    key: 'k1',
    packageName: 'com.wintersold1er.dshportal',
    channelId: 'dsh_events',
    notificationId: 1,
    postTime: 1000,
    receivedAt: 1000,
    title: null,
    text: null,
    bigText: null,
    structured: { v: 1, event: 'turn-complete', session: 'session-x' },
    degradedReason: null,
    ...overrides,
  };
}

function renderBanner(
  notification: DshNotificationRecord,
  onDismiss = jest.fn(),
  themeMode: 'system' | 'dark' = 'system',
  onOpen?: () => void,
) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <NotificationBanner
        themeMode={themeMode}
        notification={notification}
        onDismiss={onDismiss}
        onOpen={onOpen}
      />,
    );
  });
  activeTrees.push(tree);
  return { tree, onDismiss, onOpen };
}

// toJSON 树为纯对象（含 children），需按对象遍历取词
function traverseText(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(traverseText).join('');
  if (typeof node === 'object') {
    const record = node as { children?: unknown; props?: { children?: unknown } };
    return traverseText(record.children ?? record.props?.children);
  }
  return '';
}

function allText(tree: renderer.ReactTestRenderer): string {
  return traverseText(tree.toJSON());
}

function hostNodes(tree: renderer.ReactTestRenderer, testID: string): renderer.ReactTestInstance[] {
  return tree.root
    .findAllByProps({ testID })
    .filter((n) => typeof n.type === 'string');
}

function pressNode(tree: renderer.ReactTestRenderer, testID: string): void {
  const nodes = tree.root.findAllByProps({ testID });
  const pressable = nodes.find((n) => typeof n.props.onPress === 'function');
  if (!pressable) throw new Error(`未找到 testID=${testID} 的可点击节点`);
  act(() => {
    (pressable.props as { onPress: () => void }).onPress();
  });
}

function bannerStyle(tree: renderer.ReactTestRenderer): Record<string, unknown> {
  const banner = hostNodes(tree, 'notification-banner')[0];
  const style = Array.isArray(banner.props.style) ? banner.props.style : [banner.props.style];
  return style.find(
    (s) => s && typeof s === 'object' && 'borderColor' in (s as object),
  ) as Record<string, unknown>;
}

describe('NotificationBanner', () => {
  it('显示事件中文标签与显示文本；「知道了」调用 onDismiss', () => {
    const { tree, onDismiss } = renderBanner(
      rec({ text: '等待你的输入', structured: { v: 1, event: 'needs-input', session: 'session-x' } }),
    );
    expect(hostNodes(tree, 'notification-banner').length).toBe(1);
    const text = allText(tree);
    expect(text).toContain('需要输入');
    expect(text).toContain('等待你的输入');
    expect(text).toContain('知道了');
    pressNode(tree, 'notification-banner-dismiss');
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('needs-input / needs-approval 视觉强调（警示色加粗边框）', () => {
    const urgentInput = renderBanner(rec({ structured: { v: 1, event: 'needs-input' } }));
    const styleInput = bannerStyle(urgentInput.tree);
    expect(styleInput.borderColor).toBe('#b45309'); // LIGHT.warn
    expect(styleInput.borderWidth).toBe(2);

    const urgentApproval = renderBanner(rec({ structured: { v: 1, event: 'needs-approval' } }));
    expect(bannerStyle(urgentApproval.tree).borderColor).toBe('#b45309');

    const normal = renderBanner(rec({ structured: { v: 1, event: 'turn-complete' } }));
    const styleNormal = bannerStyle(normal.tree);
    expect(styleNormal.borderColor).toBe('#0b6bcb'); // LIGHT.accent
    expect(styleNormal.borderWidth).toBe(1);
  });

  it('无任何正文：显示文本回退（structured.event 原文，再兜底「DSH 事件」）', () => {
    const withEvent = renderBanner(rec({ structured: { v: 1, event: 'future-event' } }));
    expect(allText(withEvent.tree)).toContain('future-event');
    const bare = renderBanner(rec({ structured: null, degradedReason: 'no_subtext' }));
    expect(allText(bare.tree)).toContain('DSH 事件');
    expect(allText(bare.tree)).toContain('事件');
  });

  it('themeMode=dark：暗色卡片背景', () => {
    const { tree } = renderBanner(rec({ text: '正文' }), jest.fn(), 'dark');
    const banner = hostNodes(tree, 'notification-banner')[0];
    const style = Array.isArray(banner.props.style) ? banner.props.style : [banner.props.style];
    const box = style.find(
      (s) => s && typeof s === 'object' && 'backgroundColor' in (s as object),
    ) as Record<string, unknown>;
    expect(box.backgroundColor).toBe('#151c24');
  });

  it('提供 onOpen：显示「打开对话」按钮，点击调用 onOpen；「知道了」保留且独立', () => {
    const onOpen = jest.fn();
    const onDismiss = jest.fn();
    const { tree } = renderBanner(
      rec({ structured: { v: 1, event: 'needs-input', session: 'session-x' } }),
      onDismiss,
      'system',
      onOpen,
    );
    expect(hostNodes(tree, 'notification-banner-open').length).toBe(1);
    expect(hostNodes(tree, 'notification-banner-dismiss').length).toBe(1);
    const text = allText(tree);
    expect(text).toContain('打开对话');
    expect(text).toContain('知道了');
    pressNode(tree, 'notification-banner-open');
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    pressNode(tree, 'notification-banner-dismiss');
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledTimes(1); // 互不影响
  });

  it('不提供 onOpen：不显示「打开对话」按钮（向后兼容，仅「知道了」）', () => {
    const { tree } = renderBanner(rec({ structured: { v: 1, event: 'turn-complete', session: 'session-x' } }));
    expect(hostNodes(tree, 'notification-banner-open').length).toBe(0);
    expect(hostNodes(tree, 'notification-banner-dismiss').length).toBe(1);
    expect(allText(tree)).toContain('知道了');
    expect(allText(tree)).not.toContain('打开对话');
  });
});
