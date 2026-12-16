/**
 * BrowseScreen：服务端 HTTP 状态错误（含 401 登录页）不得隐藏 WebView；
 * 仅主文档网络失败（onError）显示错误页 + 重试；
 * 子资源 HTTP/网络错误忽略；仅允许同源 http/https 导航（外部链接交系统浏览器）。
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import 'react-native';

// react-native-webview 以 ESM 发布且 jest 默认不转换 node_modules，
// 与 App.test.tsx 一致，替换为轻量 stub（直接透传 props，供触发回调）。
// imperative handle（reload/injectJavaScript 等）按实例创建一次并捕获到
// __capturedHandles，供会话目标测试断言 injectJavaScript 调用。
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const capturedHandles: Array<Record<string, unknown>> = [];
  const ForwardRef = React.forwardRef(
    (props: Record<string, unknown>, ref: unknown) => {
      // 与真实 react-native-webview 同构：通过 useImperativeHandle 暴露 imperative API
      // （重试重载等回调会调用 reload()/injectJavaScript()，stub 必须提供同名方法）
      React.useImperativeHandle(
        ref,
        () => {
          const handle = {
            reload: jest.fn(),
            goBack: jest.fn(),
            goForward: jest.fn(),
            injectJavaScript: jest.fn(),
            postMessage: jest.fn(),
            stopLoading: jest.fn(),
            requestFocus: jest.fn(),
            clearFormData: jest.fn(),
            clearCache: jest.fn(),
            clearHistory: jest.fn(),
          };
          capturedHandles.push(handle);
          return handle;
        },
        [],
      );
      return React.createElement(View, props, null);
    }
  );
  return {
    __esModule: true,
    WebView: ForwardRef,
    WebViewNavigation: {},
    __capturedHandles: capturedHandles,
  };
});

import React from 'react';
import { Linking, StatusBar, StyleSheet } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import BrowseScreen, { BrowseScreenProps } from '../src/screens/BrowseScreen';

const webviewStub = require('react-native-webview') as {
  __capturedHandles: Array<{ injectJavaScript: jest.Mock }>;
};

const MAIN_URL = 'http://dsh.example.com:3080/';

const defaultProps: BrowseScreenProps = {
  url: MAIN_URL,
  themeMode: 'system',
  status: null,
  mode: 'direct' as const,
  reloadKey: 0,
  foregroundPromptVisible: false,
  reconnectPending: false,
  connectError: null,
  onBack: jest.fn(),
  onSettings: jest.fn(),
  onDisconnect: jest.fn(),
  onReconnect: jest.fn(),
};

type AnyProps = Record<string, any>;

const activeTrees: renderer.ReactTestRenderer[] = [];

beforeEach(() => {
  webviewStub.__capturedHandles.length = 0;
});

function renderScreen(overrides: Partial<BrowseScreenProps> = {}) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<BrowseScreen {...defaultProps} {...overrides} />);
  });
  activeTrees.push(tree);
  return tree;
}

afterEach(() => {
  while (activeTrees.length) {
    try { activeTrees.pop()!.unmount(); } catch { /* 已卸载则忽略 */ }
  }
});

function webViewHost(tree: renderer.ReactTestRenderer) {
  return tree.root.findByProps({ testID: 'webview' });
}

function webViewCount(tree: renderer.ReactTestRenderer) {
  // react-test-renderer 会为 host 节点同时匹配到组合组件（forwardRef 包裹的 View），
  // 与 App.test.tsx 的 ≥1 断言口径一致
  return tree.root.findAllByProps({ testID: 'webview' }).length;
}

function webViewPresent(tree: renderer.ReactTestRenderer) {
  return webViewCount(tree) >= 1;
}

function retryCount(tree: renderer.ReactTestRenderer) {
  return tree.root.findAllByProps({ testID: 'retry-button' }).length;
}

describe('BrowseScreen — HTTP 错误不阻断渲染', () => {
  it('首次加载直接渲染 WebView（loadError 初值为 null，登录页可见）', () => {
    const tree = renderScreen();
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
  });

  it('401 onHttpError 后 WebView 仍渲染，不显示错误页（仅轻量提示）', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onHttpError({
        nativeEvent: { statusCode: 401, url: 'http://dsh.example.com:3080/login' },
      });
    });
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
    // 非阻断轻量提示条出现（不覆盖 WebView）
    expect(tree.root.findAllByProps({ testID: 'http-error-notice' }).length).toBeGreaterThanOrEqual(1);
  });

  it('500 onHttpError 同样不卸载 WebView', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onHttpError({
        nativeEvent: { statusCode: 500, url: 'http://dsh.example.com:3080/api/health' },
      });
    });
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
  });

  it('子资源 onHttpError 不触发错误页', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onHttpError({
        nativeEvent: { statusCode: 404, url: 'http://dsh.example.com:3080/sub/logo.png' },
      });
    });
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
  });
});

describe('BrowseScreen — 主文档 onError 显示错误页与重试', () => {
  it('net::ERR_CONNECTION_REFUSED：隐藏 WebView、显示错误页与重试；重试后 WebView 恢复', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onError({
        nativeEvent: { url: MAIN_URL, code: -1004, description: 'net::ERR_CONNECTION_REFUSED' },
        preventDefault: () => {},
      });
    });
    expect(webViewCount(tree)).toBe(0);
    expect(retryCount(tree)).toBeGreaterThanOrEqual(1);
    // 重试 → WebView 重新挂载
    const retry = tree.root.findByProps({ testID: 'retry-button' });
    act(() => {
      (retry.props as AnyProps).onPress();
    });
    expect(webViewPresent(tree)).toBe(true);
  });

  it('导航后主文档失败：用新 URL 判断主文档失败', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    const newUrl = 'http://dsh.example.com:3080/new-page';
    act(() => {
      (webView.props as AnyProps).onNavigationStateChange({ url: newUrl, canGoBack: false });
    });
    act(() => {
      (webView.props as AnyProps).onError({
        nativeEvent: { url: newUrl, code: -1004, description: 'net::ERR_CONNECTION_REFUSED' },
        preventDefault: () => {},
      });
    });
    expect(webViewCount(tree)).toBe(0);
    expect(retryCount(tree)).toBeGreaterThanOrEqual(1);
  });

  it('子资源 onError（ERR_NAME_NOT_RESOLVED）：忽略，WebView 保持渲染且无错误页', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    const preventDefault = jest.fn();
    act(() => {
      (webView.props as AnyProps).onError({
        nativeEvent: {
          url: 'http://dsh.example.com:3080/sub/api.json',
          code: -1009,
          description: 'net::ERR_NAME_NOT_RESOLVED',
        },
        preventDefault,
      });
    });
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
    expect(preventDefault).toHaveBeenCalled();
  });

  it('无法判定 URL 的网络错误：忽略为子资源，不显示错误页', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onError({
        nativeEvent: { code: -1004, description: 'net::ERR_CONNECTION_REFUSED' },
        preventDefault: () => {},
      });
    });
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
  });
});

describe('BrowseScreen — 导航策略（同源放行、外部交系统浏览器）', () => {
  it('同源 http/https 导航放行（含 token 登录后的同源跳转）', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    let sameOrigin: unknown;
    let sameOriginPath: unknown;
    act(() => {
      sameOrigin = (webView.props as AnyProps).onShouldStartLoadWithRequest({
        url: 'http://dsh.example.com:3080/login?token=abc123',
      });
      sameOriginPath = (webView.props as AnyProps).onShouldStartLoadWithRequest({
        url: 'http://dsh.example.com:3080/some/path',
      });
    });
    expect(sameOrigin).toBe(true);
    expect(sameOriginPath).toBe(true);
  });

  it('about:blank 放行', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    let aboutBlank: unknown;
    act(() => {
      aboutBlank = (webView.props as AnyProps).onShouldStartLoadWithRequest({ url: 'about:blank' });
    });
    expect(aboutBlank).toBe(true);
  });

  it('非 http/https scheme：拦截并显示提示', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    let result: unknown;
    act(() => {
      result = (webView.props as AnyProps).onShouldStartLoadWithRequest({ url: 'file:///etc/hosts' });
    });
    expect(result).toBe(false);
    expect(webViewPresent(tree)).toBe(true);
  });

  it('外部 http/https 链接：交系统浏览器（Linking.openURL）并返回 false', () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    try {
      const tree = renderScreen();
      const webView = webViewHost(tree);
      let result: unknown;
      act(() => {
        result = (webView.props as AnyProps).onShouldStartLoadWithRequest({
          url: 'https://external.example.com/landing',
        });
      });
      expect(result).toBe(false);
      expect(openSpy).toHaveBeenCalledWith('https://external.example.com/landing');
      // WebView 保持可用（不被拦截替换）
      expect(webViewPresent(tree)).toBe(true);
      } finally {
      openSpy.mockRestore();
    }
  });
});

function statusBarBarStyle(tree: renderer.ReactTestRenderer) {
  const statusBar = tree.root.findByType(StatusBar);
  return (statusBar.props as AnyProps).barStyle;
}

function statusBarBackground(tree: renderer.ReactTestRenderer) {
  const bar = tree.root.findByProps({ testID: 'status-bar' });
  const style = (bar.props as AnyProps).style;
  const flat = Array.isArray(style) ? style : [style];
  for (const entry of flat) {
    if (entry && typeof entry === 'object' && 'backgroundColor' in entry) {
      return entry.backgroundColor;
    }
  }
  return undefined;
}

describe('BrowseScreen — 顶栏跟随外观模式（themeMode prop）', () => {
  function mockOsScheme(scheme: 'light' | 'dark' | null) {
    jest.spyOn(require('react-native'), 'useColorScheme').mockReturnValue(scheme as 'light' | 'dark' | null);
  }
  afterEach(() => {
    jest.restoreAllMocks();
  });

  function statusBarColors(tree: renderer.ReactTestRenderer) {
    const bar = tree.root.findByProps({ testID: 'status-bar' });
    const flat = Array.isArray(bar.props.style) ? bar.props.style.flat() : [bar.props.style];
    return flat.map((e: Record<string, unknown>) => e?.backgroundColor).find(Boolean) as string;
  }

  it('themeMode=dark → 顶栏暗色（DARK.card）+ 注入脚本强制暗色', () => {
    const tree = renderScreen({ themeMode: 'dark' });
    expect(statusBarColors(tree)).toBe('#151c24');
    const script = (webViewHost(tree).props as AnyProps).injectedJavaScriptBeforeContentLoaded;
    expect(script).toContain('#0b0f14');
    expect(script).toContain('colorScheme');
    expect(script).toContain('data-ds-dark-theme');
  });

  it('themeMode=light → 顶栏亮色（LIGHT.card）+ 注入脚本强制亮色', () => {
    const tree = renderScreen({ themeMode: 'light' });
    expect(statusBarColors(tree)).toBe('#ffffff');
    const script = (webViewHost(tree).props as AnyProps).injectedJavaScriptBeforeContentLoaded;
    expect(script).toContain('#f2f5f9');
    expect(script).toContain('colorScheme');
    expect(script).toContain('data-ds-theme-source');
  });

  it('themeMode=system（jest 默认 light）→ 顶栏亮色；system + 系统 dark → 暗色', () => {
    const lightTree = renderScreen({ themeMode: 'system' });
    expect(statusBarColors(lightTree)).toBe('#ffffff');

    mockOsScheme('dark');
    const darkTree = renderScreen({ themeMode: 'system' });
    expect(statusBarColors(darkTree)).toBe('#151c24');
    const script = (webViewHost(darkTree).props as AnyProps).injectedJavaScriptBeforeContentLoaded;
    expect(script).toContain('#0b0f14');
  });

  it('注入脚本不包含页面上报逻辑（不再依赖页面 postMessage）', () => {
    const tree = renderScreen({ themeMode: 'system' });
    const script = (webViewHost(tree).props as AnyProps).injectedJavaScriptBeforeContentLoaded;
    expect(typeof script).toBe('string');
    expect(script).not.toContain('ReactNativeWebView');
    expect(script).not.toContain('postMessage');
    expect(script).toContain('__dshPortalForceTheme');
  });
});

describe('BrowseScreen — H2：重连后错误页清理（reloadKey 变化）', () => {
  it('H2a：主文档 onError → 错误页卸载 WebView → reloadKey 变化 → WebView 重新渲染、错误页消失', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    const webViewBefore = webView;
    act(() => {
      (webView.props as AnyProps).onError({
        nativeEvent: { url: MAIN_URL, code: -1004, description: 'net::ERR_CONNECTION_REFUSED' },
        preventDefault: () => {},
      });
    });
    // 错误页已出现、WebView 卸载
    expect(webViewCount(tree)).toBe(0);
    expect(retryCount(tree)).toBeGreaterThanOrEqual(1);

    act(() => {
      tree.update(<BrowseScreen {...defaultProps} reloadKey={1} />);
    });
    // WebView 重新渲染（新实例）、错误页消失
    const webViewAfter = webViewHost(tree);
    expect(webViewAfter).not.toBe(webViewBefore);
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
  });

  it('H2b：onRenderProcessGone → crashed 错误页 → reloadKey 变化 → WebView 重新渲染、错误页消失', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onRenderProcessGone();
    });
    expect(webViewCount(tree)).toBe(0);
    expect(retryCount(tree)).toBeGreaterThanOrEqual(1);

    act(() => {
      tree.update(<BrowseScreen {...defaultProps} reloadKey={1} />);
    });
    expect(webViewPresent(tree)).toBe(true);
    expect(retryCount(tree)).toBe(0);
  });
});

describe('BrowseScreen — H3：顶栏颜色跟随 themeMode（系统回退）', () => {
  it('themeMode=dark → 顶栏/状态条暗色', () => {
    const tree = renderScreen({ themeMode: 'dark' });
    const bar = tree.root.findByProps({ testID: 'status-bar' });
    const flat = Array.isArray(bar.props.style) ? bar.props.style.flat() : [bar.props.style];
    const bg = flat.map((e: Record<string, unknown>) => e?.backgroundColor).find(Boolean);
    expect(bg).toBe('#151c24');
  });

  it('system + 系统色调 dark → 暗色顶栏 + 暗色脚本（未 mock 时为 light 兜底）', () => {
    jest.spyOn(require('react-native'), 'useColorScheme').mockReturnValue('dark');
    const tree = renderScreen({ themeMode: 'system' });
    const bar = tree.root.findByProps({ testID: 'status-bar' });
    const flat = Array.isArray(bar.props.style) ? bar.props.style.flat() : [bar.props.style];
    const bg = flat.map((e: Record<string, unknown>) => e?.backgroundColor).find(Boolean);
    expect(bg).toBe('#151c24');
    const script = (webViewHost(tree).props as AnyProps).injectedJavaScriptBeforeContentLoaded;
    expect(script).toContain('#0b0f14');
    jest.restoreAllMocks();
  });
});

describe('BrowseScreen — M2：注入脚本为强制脚本（非上报桥）', () => {
  it('WebView 注入的脚本是 buildThemeForceScript：含 colorScheme/data-ds-dark-theme/preload，无上报逻辑', () => {
    const tree = renderScreen({ themeMode: 'dark' });
    const script = (webViewHost(tree).props as AnyProps).injectedJavaScriptBeforeContentLoaded;
    expect(typeof script).toBe('string');
    expect(script).toContain('colorScheme');
    expect(script).toContain('data-ds-dark-theme');
    expect(script).toContain('data-dsh-theme-preload');
    expect(script).toContain('#0b0f14');
    expect(script).not.toContain('postMessage');
    expect(script).not.toContain('ReactNativeWebView');
  });
});

describe('BrowseScreen — 首帧占位层（消除白屏闪烁）', () => {
  function placeholderHost(tree: renderer.ReactTestRenderer) {
    const nodes = tree.root.findAllByProps({ testID: 'webview-placeholder' });
    return nodes.length > 0 ? nodes[0] : null;
  }

  function webViewOpacity(tree: renderer.ReactTestRenderer) {
    const webView = webViewHost(tree);
    const style = StyleSheet.flatten((webView.props as AnyProps).style);
    return style?.opacity;
  }

  it('初始加载未完成：占位层存在且 WebView opacity 为 0', () => {
    const tree = renderScreen();
    expect(placeholderHost(tree)).not.toBeNull();
    expect(webViewOpacity(tree)).toBe(0);
  });

  it('onLoadEnd 后：占位消失且 WebView opacity 为 1', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onLoadEnd?.();
    });
    expect(placeholderHost(tree)).toBeNull();
    expect(webViewOpacity(tree)).toBe(1);
  });

  it('onError（主文档失败）后：错误页出现、占位层消失（不挡重试按钮）；重试后占位重新出现', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onError({
        nativeEvent: { url: MAIN_URL, code: -1004, description: 'net::ERR_CONNECTION_REFUSED' },
        preventDefault: () => {},
      });
    });
    // 错误页出现、WebView 与占位层都已卸载（不遮挡重试按钮）
    expect(webViewCount(tree)).toBe(0);
    expect(placeholderHost(tree)).toBeNull();
    const retry = tree.root.findByProps({ testID: 'retry-button' });
    act(() => {
      (retry.props as AnyProps).onPress();
    });
    // 重试后 WebView 恢复挂载，占位重新出现（新挂载、尚未加载完成）
    expect(webViewPresent(tree)).toBe(true);
    expect(placeholderHost(tree)).not.toBeNull();
    expect(webViewOpacity(tree)).toBe(0);
  });

  it('reloadKey 变化后：占位重新出现且 WebView opacity 为 0', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    act(() => {
      (webView.props as AnyProps).onLoadEnd?.();
    });
    expect(placeholderHost(tree)).toBeNull();

    act(() => {
      tree.update(<BrowseScreen {...defaultProps} reloadKey={1} />);
    });
    expect(placeholderHost(tree)).not.toBeNull();
    expect(webViewOpacity(tree)).toBe(0);
  });

  it('初始渲染时 containerStyle/style 背景色一致且占位层使用同色（不透明暗色占位辅助）', () => {
    const tree = renderScreen();
    const webView = webViewHost(tree);
    const containerStyle = (webView.props as AnyProps).containerStyle;
    const style = StyleSheet.flatten((webView.props as AnyProps).style);
    expect(typeof containerStyle.backgroundColor).toBe('string');
    expect(style.backgroundColor).toBe(containerStyle.backgroundColor);
    const placeholder = tree.root.findByProps({ testID: 'webview-placeholder' });
    const placeholderStyle = StyleSheet.flatten((placeholder.props as AnyProps).style);
    expect(placeholderStyle.backgroundColor).toBe(containerStyle.backgroundColor);
  });
});

describe('BrowseScreen — 会话目标应用（深链/通知点击）', () => {
  it('不传 sessionTarget（旧 props）：行为不变，仅注入主题脚本', () => {
    const tree = renderScreen();
    const script = (webViewHost(tree).props as AnyProps)
      .injectedJavaScriptBeforeContentLoaded as string;
    expect(script).toContain('__dshPortalForceTheme');
    expect(script).not.toContain('dsh.sessions.current');
  });

  it('新 sessionTarget：预注入脚本含 localStorage 会话选择；onSessionTargetApplied 按 requestId 回调', () => {
    const onApplied = jest.fn();
    const tree = renderScreen({
      sessionTarget: { sessionId: 'session-abc', requestId: 1 },
      onSessionTargetApplied: onApplied,
    });
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(onApplied).toHaveBeenCalledWith(1);
    const script = (webViewHost(tree).props as AnyProps)
      .injectedJavaScriptBeforeContentLoaded as string;
    expect(script).toContain('__dshPortalForceTheme'); // 主题脚本保留
    expect(script).toContain('dsh.sessions.current');
    expect(script).toContain(JSON.stringify(JSON.stringify({ sessionId: 'session-abc' })));
  });

  it('新目标重挂载 WebView（key 随 nonce 变化）；同 requestId 去重不重复应用；新 requestId 再次应用', () => {
    const onApplied = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<BrowseScreen {...defaultProps} onSessionTargetApplied={onApplied} />);
    });
    activeTrees.push(tree);
    const initial = webViewHost(tree);

    // 首次目标 → 应用（重挂载）
    act(() => {
      tree.update(
        <BrowseScreen
          {...defaultProps}
          sessionTarget={{ sessionId: 'session-abc', requestId: 1 }}
          onSessionTargetApplied={onApplied}
        />,
      );
    });
    const afterFirst = webViewHost(tree);
    expect(afterFirst).not.toBe(initial);
    expect(onApplied).toHaveBeenCalledTimes(1);

    // 同一 requestId（新对象引用）→ 去重：不重挂载、不重复回调
    act(() => {
      tree.update(
        <BrowseScreen
          {...defaultProps}
          sessionTarget={{ sessionId: 'session-abc', requestId: 1 }}
          onSessionTargetApplied={onApplied}
        />,
      );
    });
    expect(webViewHost(tree)).toBe(afterFirst);
    expect(onApplied).toHaveBeenCalledTimes(1);

    // 新 requestId → 再次应用（预注入脚本切换到新会话）
    act(() => {
      tree.update(
        <BrowseScreen
          {...defaultProps}
          sessionTarget={{ sessionId: 'session-def', requestId: 2 }}
          onSessionTargetApplied={onApplied}
        />,
      );
    });
    const afterSecond = webViewHost(tree);
    expect(afterSecond).not.toBe(afterFirst);
    expect(onApplied).toHaveBeenCalledTimes(2);
    expect(onApplied).toHaveBeenLastCalledWith(2);
    const script = (afterSecond.props as AnyProps)
      .injectedJavaScriptBeforeContentLoaded as string;
    expect(script).toContain('session-def');
    expect(script).not.toContain('session-abc');
  });

  it('onLoadEnd：注入主题兜底 + 会话 select 兜底脚本（;true; 约定）；延迟确认成功后清除本地目标（手动重载不被旧会话覆盖）', () => {
    jest.useFakeTimers();
    try {
      const onApplied = jest.fn();
      const tree = renderScreen({
        sessionTarget: { sessionId: 'session-abc', requestId: 1 },
        onSessionTargetApplied: onApplied,
      });
      const handles = webviewStub.__capturedHandles;
      expect(handles.length).toBeGreaterThanOrEqual(1);
      const handle = handles[handles.length - 1]; // 当前 WebView 实例的 imperative handle
      const webViewBefore = webViewHost(tree);
      const inject = handle.injectJavaScript as jest.Mock;
      // 挂载期 theme effect 已注入一次；记录基线，onLoadEnd 后应恰好新增 2 次
      const callsBeforeLoadEnd = inject.mock.calls.length;
      act(() => {
        (webViewBefore.props as AnyProps).onLoadStart?.();
        (webViewBefore.props as AnyProps).onLoadEnd?.();
      });
      expect(inject.mock.calls.length).toBe(callsBeforeLoadEnd + 2); // 主题兜底 + 会话 select 兜底
      const themeCall = String(inject.mock.calls[callsBeforeLoadEnd][0]);
      const selectCall = String(inject.mock.calls[callsBeforeLoadEnd + 1][0]);
      expect(themeCall).toContain('__dshPortalForceTheme');
      expect(themeCall.endsWith(';true;')).toBe(true); // 保持既有末值约定
      expect(selectCall).toContain('data-row-key');
      expect(selectCall).toContain('session:');
      expect(selectCall).toContain('"session-abc"'); // JSON.stringify 嵌入
      expect(selectCall.endsWith(';true;')).toBe(true);
      // 确认定时器运行前：目标尚未清理（延迟确认机制，error 事件有机会先送达）
      const scriptPending = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptPending).toContain('dsh.sessions.current');
      // 确认后（本代际无失败）：本地目标清除 → 预注入脚本回到纯主题；WebView 不重挂载（key 不变）
      act(() => {
        jest.advanceTimersByTime(200);
      });
      const webViewAfter = webViewHost(tree);
      expect(webViewAfter).toBe(webViewBefore);
      expect(handles.length).toBe(1); // 全程仅一次挂载
      const scriptAfter = (webViewAfter.props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptAfter).toContain('__dshPortalForceTheme');
      expect(scriptAfter).not.toContain('dsh.sessions.current');
      // 确认后的后续手动重载（新代际加载成功）：不再注入旧会话
      act(() => {
        (webViewAfter.props as AnyProps).onLoadStart?.();
        (webViewAfter.props as AnyProps).onLoadEnd?.();
        jest.advanceTimersByTime(200);
      });
      const scriptReload = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptReload).not.toContain('dsh.sessions.current');
    } finally {
      jest.useRealTimers();
    }
  });

  it('初始挂载即有目标（连接页 pending 后进入浏览页）：首帧注入目标、WebView 仅挂载一次（无多余空载重挂载）；onSessionTargetApplied 通知一次', () => {
    jest.useFakeTimers();
    try {
      const onApplied = jest.fn();
      const tree = renderScreen({
        sessionTarget: { sessionId: 'session-first', requestId: 1 },
        onSessionTargetApplied: onApplied,
      });
      // 首帧：预注入脚本已含目标（不再先以无目标脚本挂载再 effect 重挂载）
      const script = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(script).toContain('dsh.sessions.current');
      expect(script).toContain('session-first');
      // WebView 仅挂载一次（handle 每次挂载 push 一个）：无多余 remount
      expect(webviewStub.__capturedHandles.length).toBe(1);
      expect(onApplied).toHaveBeenCalledTimes(1);
      expect(onApplied).toHaveBeenCalledWith(1);
      // 加载成功 → 确认后清理目标；仍无重挂载
      act(() => {
        (webViewHost(tree).props as AnyProps).onLoadStart?.();
        (webViewHost(tree).props as AnyProps).onLoadEnd?.();
        jest.advanceTimersByTime(200);
      });
      expect(webviewStub.__capturedHandles.length).toBe(1);
      const scriptAfter = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptAfter).not.toContain('dsh.sessions.current');
    } finally {
      jest.useRealTimers();
    }
  });

  it('Android 真实顺序 onLoadStart→onLoadEnd(finish)→onError→onLoadEnd(finish 再次)：失败保留目标；重试后预注入脚本仍含目标 + select 兜底；重试成功后清除', () => {
    jest.useFakeTimers();
    try {
      const tree = renderScreen({
        sessionTarget: { sessionId: 'session-abc', requestId: 1 },
      });
      const webView = webViewHost(tree);
      const props = webView.props as AnyProps;
      // RNCWebViewClient.onReceivedError：先 emitFinishEvent（→onLoadEnd#1），再派发 error
      //（→onError + WebViewShared.onLoadingError 再调 onLoadEnd#2）
      act(() => {
        props.onLoadStart?.();
        props.onLoadEnd?.(); // finish#1：此刻尚无失败标记——不得据此清理目标
      });
      act(() => {
        props.onError?.({
          nativeEvent: {
            url: MAIN_URL,
            code: -1064,
            description: 'net::ERR_CONNECTION_RESET',
          },
          preventDefault: () => {},
        });
        props.onLoadEnd?.(); // finish#2（error 路径 onLoadEnd 双触发）
      });
      // 错误页出现
      expect(retryCount(tree)).toBeGreaterThanOrEqual(1);
      // 推进确认定时器：本代际已记录失败 → 绝不清理目标
      act(() => {
        jest.advanceTimersByTime(500);
      });
      // 修复前缺陷对照：旧实现 onLoadEnd#1 即清空目标 → 此处预注入脚本已丢失目标。
      // 重试：WebView 重新挂载，预注入脚本仍含目标（失败不清目标）
      const retry = tree.root.findByProps({ testID: 'retry-button' });
      act(() => {
        (retry.props as AnyProps).onPress();
      });
      const webViewRetry = webViewHost(tree);
      expect(webViewRetry).not.toBe(webView);
      const scriptRetry = (webViewRetry.props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptRetry).toContain('dsh.sessions.current');
      expect(scriptRetry).toContain('session-abc');
      // 重试加载成功（onLoadStart→onLoadEnd，无 error）：select 兜底仍可注入
      const handles = webviewStub.__capturedHandles;
      const retryHandle = handles[handles.length - 1];
      const retryInject = retryHandle.injectJavaScript as jest.Mock;
      act(() => {
        (webViewRetry.props as AnyProps).onLoadStart?.();
        (webViewRetry.props as AnyProps).onLoadEnd?.();
      });
      const retryCalls = retryInject.mock.calls.map((c) => String(c[0]));
      expect(retryCalls.some((s) => s.includes('data-row-key') && s.includes('session-abc'))).toBe(true);
      // 确认后清除本地目标（重试成功 → 后续手动重载不再强制旧会话）
      act(() => {
        jest.advanceTimersByTime(500);
      });
      const scriptCleared = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptCleared).not.toContain('dsh.sessions.current');
    } finally {
      jest.useRealTimers();
    }
  });

  it('多代际：连续两代失败目标始终保留；第三代成功后才清理（失败标记按代际复位）', () => {
    jest.useFakeTimers();
    try {
      const tree = renderScreen({
        sessionTarget: { sessionId: 'session-abc', requestId: 1 },
      });
      const failOnce = (webView: renderer.ReactTestInstance) => {
        const p = webView.props as AnyProps;
        act(() => {
          p.onLoadStart?.();
          p.onLoadEnd?.();
        });
        act(() => {
          p.onError?.({
            nativeEvent: { url: MAIN_URL, code: -1064, description: 'net::ERR_CONNECTION_RESET' },
            preventDefault: () => {},
          });
          p.onLoadEnd?.();
        });
        act(() => {
          jest.advanceTimersByTime(500);
        });
      };
      const pressRetry = () => {
        const retry = tree.root.findByProps({ testID: 'retry-button' });
        act(() => {
          (retry.props as AnyProps).onPress();
        });
        return webViewHost(tree);
      };
      // 第一代失败
      failOnce(webViewHost(tree));
      // 第二代失败：目标仍在（重试挂载脚本含目标）
      const second = pressRetry();
      expect(((second.props as AnyProps).injectedJavaScriptBeforeContentLoaded as string)).toContain('session-abc');
      failOnce(second);
      // 第三代成功：onLoadStart→onLoadEnd 无 error → 确认后清理
      const third = pressRetry();
      expect(((third.props as AnyProps).injectedJavaScriptBeforeContentLoaded as string)).toContain('session-abc');
      act(() => {
        (third.props as AnyProps).onLoadStart?.();
        (third.props as AnyProps).onLoadEnd?.();
        jest.advanceTimersByTime(500);
      });
      const scriptFinal = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptFinal).not.toContain('dsh.sessions.current');
      expect(retryCount(tree)).toBe(0); // 成功加载后无错误页
    } finally {
      jest.useRealTimers();
    }
  });

  it('在途旧代际确认定时器不清理新目标：成功后新目标到达 → 旧定时器作废，新目标加载成功后才清理', () => {
    jest.useFakeTimers();
    try {
      const tree = renderScreen({
        sessionTarget: { sessionId: 'session-abc', requestId: 1 },
      });
      const first = webViewHost(tree);
      // 第一代加载成功：onLoadEnd 排程确认（旧定时器在途）
      act(() => {
        (first.props as AnyProps).onLoadStart?.();
        (first.props as AnyProps).onLoadEnd?.();
      });
      // 确认未运行前新目标到达：重挂载 + 代际作废（旧确认回调即使存活也被代际守卫拒绝）
      act(() => {
        tree.update(
          <BrowseScreen
            {...defaultProps}
            sessionTarget={{ sessionId: 'session-def', requestId: 2 }}
          />,
        );
      });
      const second = webViewHost(tree);
      expect(second).not.toBe(first);
      const scriptSecond = (second.props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptSecond).toContain('session-def');
      expect(scriptSecond).not.toContain('session-abc');
      // 推进定时器：旧确认（若未被清除）不得清理新目标
      act(() => {
        jest.advanceTimersByTime(500);
      });
      const scriptStill = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptStill).toContain('session-def');
      // 新目标自己的加载成功 → 确认后清理
      act(() => {
        (webViewHost(tree).props as AnyProps).onLoadStart?.();
        (webViewHost(tree).props as AnyProps).onLoadEnd?.();
        jest.advanceTimersByTime(500);
      });
      const scriptCleared = (webViewHost(tree).props as AnyProps)
        .injectedJavaScriptBeforeContentLoaded as string;
      expect(scriptCleared).not.toContain('dsh.sessions.current');
    } finally {
      jest.useRealTimers();
    }
  });

  it('卸载清理：在途确认定时器随组件卸载清除（无卸载后 setState / 定时器泄漏）', () => {
    jest.useFakeTimers();
    try {
      const tree = renderScreen({
        sessionTarget: { sessionId: 'session-abc', requestId: 1 },
      });
      act(() => {
        (webViewHost(tree).props as AnyProps).onLoadStart?.();
        (webViewHost(tree).props as AnyProps).onLoadEnd?.();
      });
      // 挂载期定时器：interceptMessage 提示 effect（1 个）+ 会话目标确认（1 个）
      expect(jest.getTimerCount()).toBeGreaterThanOrEqual(2);
      act(() => {
        tree.unmount();
      });
      activeTrees.pop(); // unmount 已手动执行
      // 卸载清理后所有定时器被清除
      expect(jest.getTimerCount()).toBe(0);
      // 推进时间无崩溃（回调已清除；即便触发也有 mountedRef 守卫）
      act(() => {
        jest.advanceTimersByTime(500);
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('sessionTarget 携带非法 sessionId：不注入会话脚本但回调触发（防御，不崩）', () => {
    const onApplied = jest.fn();
    const tree = renderScreen({
      sessionTarget: { sessionId: 'has space', requestId: 5 },
      onSessionTargetApplied: onApplied,
    });
    expect(onApplied).toHaveBeenCalledWith(5);
    const script = (webViewHost(tree).props as AnyProps)
      .injectedJavaScriptBeforeContentLoaded as string;
    expect(script).not.toContain('dsh.sessions.current');
    expect(script).toContain('__dshPortalForceTheme');
  });

  it('未提供 onSessionTargetApplied：应用目标不崩（可选回调）', () => {
    const tree = renderScreen({
      sessionTarget: { sessionId: 'session-abc', requestId: 1 },
    });
    const script = (webViewHost(tree).props as AnyProps)
      .injectedJavaScriptBeforeContentLoaded as string;
    expect(script).toContain('dsh.sessions.current');
  });
});
