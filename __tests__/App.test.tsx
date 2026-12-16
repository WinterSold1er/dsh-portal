/**
 * App 冒烟测试：应用在缺少原生模块 DSHTunnel 的环境下完成引导并渲染到连接页。
 * （对 SSH 原生模块缺失不允许让应用崩溃——连接页必须可用。）
 */
import { jest, it, expect } from '@jest/globals';
import 'react-native';

// react-native-webview 以 ESM 发布且 jest 默认不转换 node_modules，
// 冒烟测试只验证引导 + 连接页，因此替换为轻量 stub。
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    WebView: (props: Record<string, unknown>) => React.createElement(View, props, null),
    WebViewNavigation: {},
  };
});

import React from 'react';
import { StatusBar } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import App from '../App';

it('完成引导并渲染连接页（缺失原生模块不崩溃）', async () => {
  let tree: renderer.ReactTestRenderer | undefined;
  act(() => {
    tree = renderer.create(<App />);
  });
  expect(tree).toBeDefined();
  if (!tree) return;
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  // react-test-renderer 会为 host 节点同时匹配到组合组件（TextInput 嵌套），故断言 ≥ 1
  const hostInputs = tree.root.findAllByProps({ testID: 'server-host' });
  const connectBtns = tree.root.findAllByProps({ testID: 'connect-button' });
  expect(hostInputs.length).toBeGreaterThanOrEqual(1);
  expect(connectBtns.length).toBeGreaterThanOrEqual(1);
  tree.unmount();
});

it('根节点渲染全局 StatusBar（system 模式按系统色调）', async () => {
  let tree: renderer.ReactTestRenderer | undefined;
  act(() => {
    tree = renderer.create(<App />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
  if (!tree) return;
  const bars = tree.root.findAllByType(StatusBar);
  expect(bars.length).toBeGreaterThanOrEqual(1);
  // jest 默认 useColorScheme() = 'light' → themeMode='system' → 亮色容器
  expect((bars[0].props as Record<string, unknown>).barStyle).toBe('dark-content');
  expect((bars[0].props as Record<string, unknown>).backgroundColor).toBe('#f2f5f9');
  tree.unmount();
});
