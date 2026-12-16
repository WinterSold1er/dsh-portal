/**
 * ListenerPermissionBanner 组件测试：仅在 available && listenerGranted===false
 * 时显示；「重新授权」回调 onOpenListenerSettings；其他情况返回 null。
 */
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import 'react-native';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import ListenerPermissionBanner from '../../src/components/ListenerPermissionBanner';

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

function renderBanner(props: {
  listenerGranted: boolean | null;
  available: boolean;
  onOpenListenerSettings?: jest.Mock;
}) {
  const onOpenListenerSettings = props.onOpenListenerSettings ?? jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <ListenerPermissionBanner
        themeMode="system"
        listenerGranted={props.listenerGranted}
        available={props.available}
        onOpenListenerSettings={onOpenListenerSettings}
      />,
    );
  });
  activeTrees.push(tree);
  return { tree, onOpenListenerSettings };
}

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

function countOf(tree: renderer.ReactTestRenderer, testID: string): number {
  return tree.root
    .findAllByProps({ testID })
    .filter((n) => typeof n.type === 'string').length;
}

function pressNode(tree: renderer.ReactTestRenderer, testID: string): void {
  const nodes = tree.root.findAllByProps({ testID });
  const pressable = nodes.find((n) => typeof n.props.onPress === 'function');
  if (!pressable) throw new Error(`未找到 testID=${testID} 的可点击节点`);
  act(() => {
    (pressable.props as { onPress: () => void }).onPress();
  });
}

describe('ListenerPermissionBanner', () => {
  it('available && granted=false：显示提示横幅，「重新授权」调用回调', () => {
    const onOpenListenerSettings = jest.fn();
    const { tree } = renderBanner({ listenerGranted: false, available: true, onOpenListenerSettings });
    expect(countOf(tree, 'notification-permission-banner')).toBe(1);
    expect(allText(tree)).toContain('通知使用权已失效或未授予，无法读取 DSH 通知');
    expect(allText(tree)).toContain('重新授权');
    pressNode(tree, 'notification-permission-grant');
    expect(onOpenListenerSettings).toHaveBeenCalledTimes(1);
  });

  it('granted=true：不显示', () => {
    const { tree } = renderBanner({ listenerGranted: true, available: true });
    expect(countOf(tree, 'notification-permission-banner')).toBe(0);
  });

  it('granted=null（未知）：不显示', () => {
    const { tree } = renderBanner({ listenerGranted: null, available: true });
    expect(countOf(tree, 'notification-permission-banner')).toBe(0);
  });

  it('available=false（模块不可用）：不显示', () => {
    const { tree } = renderBanner({ listenerGranted: false, available: false });
    expect(countOf(tree, 'notification-permission-banner')).toBe(0);
    expect(countOf(tree, 'notification-permission-grant')).toBe(0);
  });
});