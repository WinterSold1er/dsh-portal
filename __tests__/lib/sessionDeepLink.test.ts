/**
 * sessionDeepLink 纯函数测试：
 * - isValidSessionId：合法字符集/长度边界/非 string 输入；
 * - parseSessionDeepLink：合法/编码/末尾斜杠/多余 path/query/fragment/错误 scheme/
 *   非法百分号编码/非 string —— 一律返回 string|null，绝不抛异常；
 * - buildSessionDeepLink：规范 URL + 与 parse 往返一致；非法 id 抛 Error；
 * - buildSessionTargetScript / buildSessionSelectScript：静态断言（关键 token、
 *   JSON 转义嵌入、ES5、有界重试）+ 在 new Function 受控环境中运行
 *   （fake localStorage / fake document / 受控 setTimeout）验证真实行为：
 *   写入 key/value、click 调用、重试有界、异常不外抛；非法 id 返回安全空脚本。
 */
import { describe, it, expect } from '@jest/globals';
import {
  isValidSessionId,
  parseSessionDeepLink,
  buildSessionDeepLink,
  buildSessionTargetScript,
  buildSessionSelectScript,
  SESSION_ID_PATTERN,
} from '../../src/lib/sessionDeepLink';

const EMPTY_SCRIPT = '(function () {})();';

/** ES5 约束：不得出现 ES6 特性（const/let/箭头函数/模板字符串）。 */
function expectEs5(script: string): void {
  expect(script.includes('=>')).toBe(false);
  expect(script.includes('`')).toBe(false);
  expect(/\bconst\s/.test(script)).toBe(false);
  expect(/\blet\s/.test(script)).toBe(false);
}

describe('isValidSessionId', () => {
  it('接受非空且仅含 [A-Za-z0-9._:-] 且长度 1–200 的字符串', () => {
    expect(isValidSessionId('session-abc')).toBe(true);
    expect(isValidSessionId('session-03d544f7-1a51-46f0-a383-08200d278883')).toBe(true);
    expect(isValidSessionId('a.b_c-d:e')).toBe(true);
    expect(isValidSessionId('a')).toBe(true);
    expect(isValidSessionId('x'.repeat(200))).toBe(true);
  });

  it('拒绝空串/超长/非法字符（含注入字符）', () => {
    expect(isValidSessionId('')).toBe(false);
    expect(isValidSessionId('x'.repeat(201))).toBe(false);
    expect(isValidSessionId('has space')).toBe(false);
    expect(isValidSessionId('a/b')).toBe(false);
    expect(isValidSessionId('a"b')).toBe(false);
    expect(isValidSessionId("a'b")).toBe(false);
    expect(isValidSessionId('a\\b')).toBe(false);
    expect(isValidSessionId('a\nb')).toBe(false);
    expect(isValidSessionId('会话id')).toBe(false);
    expect(isValidSessionId('a%20b')).toBe(false);
  });

  it('非 string 输入（null/undefined/数字/对象）一律 false，绝不抛异常', () => {
    expect(isValidSessionId(null as unknown as string)).toBe(false);
    expect(isValidSessionId(undefined as unknown as string)).toBe(false);
    expect(isValidSessionId(123 as unknown as string)).toBe(false);
    expect(isValidSessionId({} as unknown as string)).toBe(false);
    expect(() => isValidSessionId(null as unknown as string)).not.toThrow();
  });

  it('SESSION_ID_PATTERN 与实现一致（200 上限）', () => {
    expect(SESSION_ID_PATTERN.test('session-abc')).toBe(true);
    expect(SESSION_ID_PATTERN.test('x'.repeat(201))).toBe(false);
  });
});

describe('parseSessionDeepLink', () => {
  it('解析合法深链（含末尾斜杠规范化）', () => {
    expect(parseSessionDeepLink('dshportal://session/session-abc')).toBe('session-abc');
    expect(parseSessionDeepLink('dshportal://session/session-abc/')).toBe('session-abc');
    expect(parseSessionDeepLink('dshportal://session/a.b_c-d:e')).toBe('a.b_c-d:e');
    expect(parseSessionDeepLink('dshportal://session/x'.concat('y'.repeat(199)))).toBe(
      'x'.concat('y'.repeat(199)),
    );
  });

  it('对 segment 做 decodeURIComponent（编码字符还原后再校验）', () => {
    // 冒号编码为 %3A，解码后合法
    expect(parseSessionDeepLink('dshportal://session/session%3Aabc')).toBe('session:abc');
    // 解码后含空格/斜杠等非法字符 → null
    expect(parseSessionDeepLink('dshportal://session/a%20b')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/a%2Fb')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/a%3Ab')).toBe('a:b');
  });

  it('非法百分号编码返回 null（绝不抛异常）', () => {
    expect(parseSessionDeepLink('dshportal://session/%zz')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/%2')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/%')).toBeNull();
    expect(() => parseSessionDeepLink('dshportal://session/%zz')).not.toThrow();
  });

  it('拒绝：无 segment/多余 path/query/fragment/错误 scheme/错误 host/空串', () => {
    expect(parseSessionDeepLink('dshportal://session/')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session//')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/a/b')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/a/b/c')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/a?x=1')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session/a#frag')).toBeNull();
    expect(parseSessionDeepLink('https://session/session-abc')).toBeNull();
    expect(parseSessionDeepLink('dshportalx://session/session-abc')).toBeNull();
    expect(parseSessionDeepLink('dshportal://other/session-abc')).toBeNull();
    expect(parseSessionDeepLink('dshportal://session')).toBeNull();
    expect(parseSessionDeepLink('DSHPORTAL://session/session-abc')).toBeNull();
    expect(parseSessionDeepLink('')).toBeNull();
    expect(parseSessionDeepLink('   ')).toBeNull();
    expect(parseSessionDeepLink('not a url')).toBeNull();
  });

  it('null/undefined/非 string 输入返回 null（绝不抛异常）', () => {
    expect(parseSessionDeepLink(null)).toBeNull();
    expect(parseSessionDeepLink(undefined)).toBeNull();
    expect(parseSessionDeepLink(123 as unknown as string)).toBeNull();
    expect(parseSessionDeepLink({} as unknown as string)).toBeNull();
    expect(() => parseSessionDeepLink(undefined)).not.toThrow();
  });

  it('与 buildSessionDeepLink 往返一致（含需编码的冒号 id）', () => {
    const ids = ['session-abc', 'a.b_c-d:e', 'x'.repeat(200), 'session:0:1'];
    for (const id of ids) {
      const url = buildSessionDeepLink(id);
      expect(parseSessionDeepLink(url)).toBe(id);
    }
  });
});

describe('buildSessionDeepLink', () => {
  it('生成规范 URL：dshportal://session/<encodeURIComponent(id)>', () => {
    expect(buildSessionDeepLink('session-abc')).toBe('dshportal://session/session-abc');
    expect(buildSessionDeepLink('session:abc')).toBe('dshportal://session/session%3Aabc');
  });

  it('非法 id 抛 Error（空/超长/非法字符/非 string）', () => {
    expect(() => buildSessionDeepLink('')).toThrow(Error);
    expect(() => buildSessionDeepLink('x'.repeat(201))).toThrow(Error);
    expect(() => buildSessionDeepLink('has space')).toThrow(Error);
    expect(() => buildSessionDeepLink('a"b')).toThrow(Error);
    expect(() => buildSessionDeepLink(null as unknown as string)).toThrow(Error);
    expect(() => buildSessionDeepLink(undefined as unknown as string)).toThrow(Error);
  });
});

describe('buildSessionTargetScript', () => {
  it('合法 id：写入 dsh.sessions.current，值恰为 JSON.stringify({sessionId})', () => {
    const script = buildSessionTargetScript('session-abc');
    expect(script).toContain('localStorage.setItem');
    expect(script).toContain('dsh.sessions.current');
    // 值以 JS 字符串字面量嵌入（外层 JSON.stringify 转义内层 JSON 值）
    expect(script).toContain(JSON.stringify(JSON.stringify({ sessionId: 'session-abc' })));
    expectEs5(script);
  });

  it('在受控 fake localStorage 环境中运行：真实写入正确 key/value，不抛异常', () => {
    const calls: Array<[string, string]> = [];
    const fakeStorage = {
      setItem(key: string, value: string) {
        calls.push([key, value]);
      },
    };
    const script = buildSessionTargetScript('session-03d544f7');
    const run = new Function('localStorage', script) as (storage: unknown) => void;
    expect(() => run(fakeStorage)).not.toThrow();
    expect(calls).toEqual([['dsh.sessions.current', '{"sessionId":"session-03d544f7"}']]);
  });

  it('localStorage.setItem 抛异常（隐私模式等）：脚本内部捕获，不外抛', () => {
    const throwingStorage = {
      setItem() {
        throw new Error('storage unavailable');
      },
    };
    const run = new Function('localStorage', buildSessionTargetScript('session-abc')) as (
      storage: unknown,
    ) => void;
    expect(() => run(throwingStorage)).not.toThrow();
  });

  it('非法/空 id：返回安全空脚本，不生成任何代用脚本（含引号/反斜杠注入 id）', () => {
    for (const bad of ['', 'has space', 'a"b', 'a\\b', 'a/b', 'x'.repeat(201), null, undefined]) {
      const script = buildSessionTargetScript(bad as string | null | undefined);
      expect(script).toBe(EMPTY_SCRIPT);
      expect(script.includes('localStorage')).toBe(false);
      expect(script.includes('dsh.sessions.current')).toBe(false);
    }
    // 注入型 id 被校验先拦截：脚本中绝不出现原始注入片段
    const injection = buildSessionTargetScript('");alert(1);//' as string);
    expect(injection).toBe(EMPTY_SCRIPT);
    expect(injection.includes('alert')).toBe(false);
  });

  it('空脚本在受控环境中运行也不抛异常', () => {
    const run = new Function('localStorage', EMPTY_SCRIPT) as (storage: unknown) => void;
    expect(() => run({ setItem() {} })).not.toThrow();
  });
});

describe('buildSessionSelectScript', () => {
  /** 构造 fake row：记录 click 次数，getAttribute 按 aria-selected 返回。 */
  function makeRow(selected: boolean) {
    return {
      clicks: 0,
      getAttribute(name: string): string | null {
        return name === 'aria-selected' ? String(selected) : null;
      },
      click(): void {
        this.clicks += 1;
      },
    };
  }

  /** 在受控环境中运行脚本：fake document + 受控 setTimeout（记录不调度执行）。 */
  function runSelectScript(
    script: string,
    querySelector: (selector: string) => unknown,
  ): { scheduled: Array<{ fn: () => void; delay: number }>; selectors: string[] } {
    const scheduled: Array<{ fn: () => void; delay: number }> = [];
    const selectors: string[] = [];
    const fakeDocument = {
      querySelector(selector: string) {
        selectors.push(selector);
        return querySelector(selector);
      },
    };
    const fakeSetTimeout = (fn: () => void, delay: number) => {
      scheduled.push({ fn, delay });
      return scheduled.length;
    };
    const run = new Function('document', 'setTimeout', script) as (
      doc: unknown,
      st: unknown,
    ) => void;
    run(fakeDocument, fakeSetTimeout);
    return { scheduled, selectors };
  }

  it('合法 id：静态断言（data-row-key 选择器、aria-selected、click、有界重试常量、ES5）', () => {
    const script = buildSessionSelectScript('session-abc');
    expect(script).toContain('data-row-key');
    expect(script).toContain('session:');
    expect(script).toContain('"session-abc"'); // JSON.stringify 嵌入
    expect(script).toContain('aria-selected');
    expect(script).toContain('.click()');
    expect(script).toContain('setTimeout');
    expect(script).toContain('MAX_ATTEMPTS = 20');
    expect(script).toContain('INTERVAL_MS = 300');
    expectEs5(script);
  });

  it('行存在且未选中：click 一次，不再调度重试', () => {
    const row = makeRow(false);
    const { scheduled, selectors } = runSelectScript(
      buildSessionSelectScript('session-abc'),
      () => row,
    );
    expect(row.clicks).toBe(1);
    expect(scheduled.length).toBe(0); // 已处理，无需重试
    expect(selectors[0]).toBe('[data-row-key="session:session-abc"]');
  });

  it('行存在且已选中（aria-selected=true）：不 click、不重试', () => {
    const row = makeRow(true);
    const { scheduled } = runSelectScript(buildSessionSelectScript('session-abc'), () => row);
    expect(row.clicks).toBe(0);
    expect(scheduled.length).toBe(0);
  });

  it('行未找到：按 300ms 间隔重试，且有界（最多 20 次重试后停止，绝不无限）', () => {
    const { scheduled } = runSelectScript(buildSessionSelectScript('session-abc'), () => null);
    // 初始 1 次 + 调度重试；驱动整个重试链（FIFO worklist，每个回调恰好执行一次）
    expect(scheduled.length).toBe(1);
    expect(scheduled[0].delay).toBe(300);
    const worklist = scheduled.splice(0);
    let executions = 1; // 初始执行
    while (worklist.length > 0) {
      const item = worklist.shift()!;
      executions += 1;
      item.fn(); // trySelect 再次运行；未找到则继续调度
      while (scheduled.length > 0) worklist.push(scheduled.shift()!);
      if (executions > 100) throw new Error('重试未收敛（疑似无限循环）');
    }
    // 总执行 = 初始 1 + 至多 20 次重试 = 21；全部间隔 300ms
    expect(executions).toBe(21);
  });

  it('重试过程中行出现：click 并停止（不再调度新重试）', () => {
    const row = makeRow(false);
    let call = 0;
    const { scheduled } = runSelectScript(buildSessionSelectScript('session-abc'), () => {
      call += 1;
      return call < 3 ? null : row; // 第 3 次查询才出现
    });
    // 驱动：第 1、2 次未找到调度重试；第 3 次找到并 click
    expect(row.clicks).toBe(0);
    expect(scheduled.length).toBe(1);
    const t1 = scheduled.splice(0)[0];
    t1.fn(); // 第 2 次执行：仍未找到（call=2 < 3）→ 调度下一次
    expect(row.clicks).toBe(0);
    expect(scheduled.length).toBe(1);
    const t2 = scheduled.splice(0)[0];
    t2.fn(); // 第 3 次执行：找到 → click
    expect(row.clicks).toBe(1);
    expect(scheduled.length).toBe(0); // click 后停止
  });

  it('querySelector 抛异常：脚本捕获不外抛，且重试仍有界', () => {
    const throwingDoc = {
      querySelector() {
        throw new Error('dom broken');
      },
    };
    const scheduled: Array<{ fn: () => void; delay: number }> = [];
    const run = new Function('document', 'setTimeout', buildSessionSelectScript('session-abc')) as (
      doc: unknown,
      st: unknown,
    ) => void;
    expect(() => run(throwingDoc, (fn: () => void, d: number) => scheduled.push({ fn, delay: d }))).not.toThrow();
    expect(scheduled.length).toBe(1);
  });

  it('非法/空 id：返回安全空脚本（无 data-row-key/click/setTimeout）', () => {
    for (const bad of ['', 'has space', 'a"b', 'a\\b', 'x'.repeat(201), null, undefined]) {
      const script = buildSessionSelectScript(bad as string | null | undefined);
      expect(script).toBe(EMPTY_SCRIPT);
      expect(script.includes('data-row-key')).toBe(false);
      expect(script.includes('setTimeout')).toBe(false);
    }
    const run = new Function('document', 'setTimeout', EMPTY_SCRIPT) as (
      doc: unknown,
      st: unknown,
    ) => void;
    expect(() => run({ querySelector() {} }, () => 0)).not.toThrow();
  });
});