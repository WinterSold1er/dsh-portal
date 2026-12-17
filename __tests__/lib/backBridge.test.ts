/**
 * backBridge：注入脚本（ES5 约束 / requestId 嵌入 / 入口校验 / 真实执行 postMessage
 * 各分支）与 parseBackBridgeMessage 的合法/非法输入矩阵。
 */
/* eslint-disable no-new-func -- 测试要求真实执行注入脚本（伪造 window 下断言
 * postMessage 内容），Function 构造器是 jest 环境下的合规执行手段，非生产代码。 */
import { describe, it, expect } from '@jest/globals';
import {
  BACK_BRIDGE_MESSAGE_TYPE,
  BACK_BRIDGE_TIMEOUT_MS,
  buildBackBridgeScript,
  parseBackBridgeMessage,
} from '../../src/lib/backBridge';

/**
 * 在伪造 window 下真实执行脚本（new Function 注入 window 形参；JSON 走 Node 全局），
 * 收集 ReactNativeWebView.postMessage 收到的原始字符串。脚本不得外抛。
 */
function runScript(
  script: string,
  win: Record<string, unknown>,
): string[] {
  const messages: string[] = [];
  win['ReactNativeWebView'] = {
    postMessage: (data: string) => {
      messages.push(data);
    },
  };
  const fn = new Function('window', script);
  fn(win);
  return messages;
}

function bridgeWindow(handleBack: unknown): Record<string, unknown> {
  return {__DSH_BACK_BRIDGE__: {handleBack}};
}

describe('backBridge — buildBackBridgeScript', () => {
  it('脚本为 ES5：不含模板字符串/箭头函数/const/let；以 ;true; 结尾', () => {
    const script = buildBackBridgeScript(1);
    expect(script).not.toContain('`');
    expect(script).not.toContain('=>');
    expect(script).not.toMatch(/\bconst\b/);
    expect(script).not.toMatch(/\blet\b/);
    expect(script.endsWith(';true;')).toBe(true);
  });

  it('脚本引用桥对象与消息契约字段，并嵌入 requestId', () => {
    const script = buildBackBridgeScript(42);
    expect(script).toContain('__DSH_BACK_BRIDGE__');
    expect(script).toContain('handleBack');
    expect(script).toContain(BACK_BRIDGE_MESSAGE_TYPE);
    expect(script).toContain('requestId: 42');
    expect(script).toContain('postMessage');
    // requestId=0 是合法最小值
    expect(buildBackBridgeScript(0)).toContain('requestId: 0');
  });

  it('requestId 非法（负数/小数/NaN/±Infinity/超安全整数/非 number）一律抛 Error', () => {
    const invalid: unknown[] = [
      -1,
      -0.5,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      '3',
      null,
      undefined,
      {},
    ];
    for (const value of invalid) {
      expect(() => buildBackBridgeScript(value as number)).toThrow(Error);
    }
    expect(() => buildBackBridgeScript(0)).not.toThrow();
    expect(() =>
      buildBackBridgeScript(Number.MAX_SAFE_INTEGER),
    ).not.toThrow();
  });

  it('真实执行：handleBack 返回 true → postMessage {handled:true} 且可被 parser 往返解析', () => {
    const win = bridgeWindow(() => true);
    const messages = runScript(buildBackBridgeScript(7), win);
    expect(messages).toHaveLength(1);
    expect(parseBackBridgeMessage(messages[0])).toEqual({
      requestId: 7,
      handled: true,
    });
  });

  it('真实执行：handleBack 返回 false / 非严格 true 的真值（1、"true"、undefined）均 handled=false', () => {
    for (const ret of [false, 1, 'true', undefined, null, {}]) {
      const messages = runScript(buildBackBridgeScript(3), bridgeWindow(() => ret));
      expect(messages).toHaveLength(1);
      expect(parseBackBridgeMessage(messages[0])).toEqual({
        requestId: 3,
        handled: false,
      });
    }
  });

  it('真实执行：handleBack 抛异常 → handled=false 且仍上报（App 依此回退）', () => {
    const win = bridgeWindow(() => {
      throw new Error('boom');
    });
    const messages = runScript(buildBackBridgeScript(5), win);
    expect(messages).toHaveLength(1);
    expect(parseBackBridgeMessage(messages[0])).toEqual({
      requestId: 5,
      handled: false,
    });
  });

  it('真实执行：桥对象缺失 / handleBack 非函数 → handled=false 且仍上报', () => {
    const noBridge = runScript(buildBackBridgeScript(9), {});
    expect(parseBackBridgeMessage(noBridge[0])).toEqual({
      requestId: 9,
      handled: false,
    });
    const notFunction = runScript(
      buildBackBridgeScript(9),
      {__DSH_BACK_BRIDGE__: {handleBack: 'nope'}},
    );
    expect(parseBackBridgeMessage(notFunction[0])).toEqual({
      requestId: 9,
      handled: false,
    });
    const nullBridge = runScript(buildBackBridgeScript(9), {
      __DSH_BACK_BRIDGE__: null,
    });
    expect(parseBackBridgeMessage(nullBridge[0])).toEqual({
      requestId: 9,
      handled: false,
    });
  });

  it('真实执行：postMessage 缺失 → 静默跳过不抛错（App 侧超时兜底）', () => {
    const win = bridgeWindow(() => true);
    delete win['ReactNativeWebView'];
    expect(() => {
      const fn = new Function('window', buildBackBridgeScript(1));
      fn(win);
    }).not.toThrow();
  });

  it('真实执行：postMessage 抛错 → 脚本不外抛（返回键路径绝不因桥故障崩溃）', () => {
    const win = bridgeWindow(() => true);
    win['ReactNativeWebView'] = {
      postMessage: () => {
        throw new Error('channel dead');
      },
    };
    expect(() => {
      const fn = new Function('window', buildBackBridgeScript(1));
      fn(win);
    }).not.toThrow();
  });
});

describe('backBridge — parseBackBridgeMessage', () => {
  it('合法消息：解析出 requestId/handled（requestId 0 合法；多余字段容忍）', () => {
    expect(
      parseBackBridgeMessage(
        JSON.stringify({
          type: BACK_BRIDGE_MESSAGE_TYPE,
          requestId: 0,
          handled: false,
        }),
      ),
    ).toEqual({requestId: 0, handled: false});
    expect(
      parseBackBridgeMessage(
        JSON.stringify({
          type: BACK_BRIDGE_MESSAGE_TYPE,
          requestId: 12,
          handled: true,
          extra: 'ignored',
        }),
      ),
    ).toEqual({requestId: 12, handled: true});
  });

  it('非字符串输入一律 null（绝不抛异常）', () => {
    expect(parseBackBridgeMessage(null)).toBeNull();
    expect(parseBackBridgeMessage(undefined)).toBeNull();
    expect(parseBackBridgeMessage(42)).toBeNull();
    expect(parseBackBridgeMessage({type: BACK_BRIDGE_MESSAGE_TYPE})).toBeNull();
    expect(parseBackBridgeMessage({requestId: 1, handled: true})).toBeNull();
  });

  it('非法 JSON / 非对象 JSON（数组、null、原始值）一律 null', () => {
    expect(parseBackBridgeMessage('not json')).toBeNull();
    expect(parseBackBridgeMessage('{')).toBeNull();
    expect(parseBackBridgeMessage('[]')).toBeNull();
    expect(parseBackBridgeMessage('null')).toBeNull();
    expect(parseBackBridgeMessage('"dsh-portal-back-result"')).toBeNull();
    expect(parseBackBridgeMessage('123')).toBeNull();
  });

  it('type 不符或缺失 → null', () => {
    expect(
      parseBackBridgeMessage(
        JSON.stringify({type: 'dsh-theme', requestId: 1, handled: true}),
      ),
    ).toBeNull();
    expect(
      parseBackBridgeMessage(JSON.stringify({requestId: 1, handled: true})),
    ).toBeNull();
  });

  it('requestId 非法（字符串/负数/小数/超安全整数/缺失）→ null', () => {
    const base = {type: BACK_BRIDGE_MESSAGE_TYPE, handled: true};
    const badIds: unknown[] = ['-1', '1', -1, 1.5, Number.MAX_SAFE_INTEGER + 1];
    for (const id of badIds) {
      expect(
        parseBackBridgeMessage(JSON.stringify({...base, requestId: id})),
      ).toBeNull();
    }
    // 缺失 requestId
    expect(parseBackBridgeMessage(JSON.stringify({type: base.type, handled: true}))).toBeNull();
  });

  it('handled 非法（字符串/数字/null/缺失）→ null；布尔 true/false 合法', () => {
    const base = {type: BACK_BRIDGE_MESSAGE_TYPE, requestId: 1};
    const badFlags: unknown[] = ['true', 'false', 1, 0, null, undefined];
    for (const flag of badFlags) {
      expect(
        parseBackBridgeMessage(JSON.stringify({...base, handled: flag})),
      ).toBeNull();
    }
    expect(
      parseBackBridgeMessage(JSON.stringify({...base, handled: true})),
    ).toEqual({requestId: 1, handled: true});
  });
});

describe('backBridge — 导出常量', () => {
  it('BACK_BRIDGE_TIMEOUT_MS 为 200–300ms 的正整数（App 超时兜底窗口）', () => {
    expect(Number.isInteger(BACK_BRIDGE_TIMEOUT_MS)).toBe(true);
    expect(BACK_BRIDGE_TIMEOUT_MS).toBeGreaterThanOrEqual(200);
    expect(BACK_BRIDGE_TIMEOUT_MS).toBeLessThanOrEqual(300);
  });
});
