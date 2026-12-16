/**
 * src/lib/notifications.ts 纯函数测试：
 * 归一化（合法/缺字段/错误类型/未知 v/空 event/降级兜底/turn number）、
 * 事件标签、显示文本优先级、元信息行、合并（去重/覆盖/排序/截断/不可变）。
 */
import { describe, it, expect } from '@jest/globals';
import {
  DshNotificationRecord,
  normalizeNotificationRecord,
  notificationEventLabel,
  notificationDisplayText,
  notificationDegradedLabel,
  notificationMetaLine,
  mergeNotifications,
} from '../../src/lib/notifications';

function rawRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'n1',
    key: '0|com.wintersold1er.dshportal|1234567',
    packageName: 'com.wintersold1er.dshportal',
    channelId: 'dsh_events',
    notificationId: 42,
    postTime: 1000,
    receivedAt: 2000,
    title: 'DSH · 回合完成',
    text: '摘要正文',
    bigText: '完整正文',
    structured: {
      v: 1,
      event: 'turn-complete',
      session: 'session-03d544f7',
      turn: 3,
      time: '2026-12-14T16:20:00.000Z',
    },
    degradedReason: null,
    ...overrides,
  };
}

function record(overrides: Partial<DshNotificationRecord> = {}): DshNotificationRecord {
  return {
    id: 'r1',
    key: 'k1',
    packageName: 'com.wintersold1er.dshportal',
    channelId: 'dsh_events',
    notificationId: 1,
    postTime: 1000,
    receivedAt: 1000,
    title: null,
    text: null,
    bigText: null,
    structured: null,
    degradedReason: null,
    ...overrides,
  };
}

describe('normalizeNotificationRecord', () => {
  it('合法完整记录：全字段保留，turn number 归一为 string', () => {
    const out = normalizeNotificationRecord(rawRecord());
    expect(out).not.toBeNull();
    expect(out).toEqual({
      id: 'n1',
      key: '0|com.wintersold1er.dshportal|1234567',
      packageName: 'com.wintersold1er.dshportal',
      channelId: 'dsh_events',
      notificationId: 42,
      postTime: 1000,
      receivedAt: 2000,
      title: 'DSH · 回合完成',
      text: '摘要正文',
      bigText: '完整正文',
      structured: {
        v: 1,
        event: 'turn-complete',
        session: 'session-03d544f7',
        turn: '3',
        time: '2026-12-14T16:20:00.000Z',
      },
      degradedReason: null,
    });
  });

  it('structured 可选字段：空串省略、非 string 丢弃、turn string 保留', () => {
    const out = normalizeNotificationRecord(
      rawRecord({
        structured: {
          v: 1,
          event: 'needs-input',
          session: '',
          turn: '7',
          reason: 123,
          time: '  2026-12-14T16:27:19.767Z  ',
          cwd: '/home/csy',
        },
      }),
    );
    expect(out?.structured).toEqual({
      v: 1,
      event: 'needs-input',
      turn: '7',
      time: '  2026-12-14T16:27:19.767Z  ',
      cwd: '/home/csy',
    });
    // session 空串省略、reason 非 string 丢弃
    expect(out?.structured?.session).toBeUndefined();
    expect((out?.structured as unknown as Record<string, unknown>).reason).toBeUndefined();
  });

  it('structured v!==1 → structured=null，兜底 unknown_version', () => {
    const out = normalizeNotificationRecord(
      rawRecord({ structured: { v: 2, event: 'turn-complete' } }),
    );
    expect(out?.structured).toBeNull();
    expect(out?.degradedReason).toBe('unknown_version');
  });

  it('structured event 缺失/空串 → missing_event', () => {
    const missing = normalizeNotificationRecord(rawRecord({ structured: { v: 1 } }));
    expect(missing?.structured).toBeNull();
    expect(missing?.degradedReason).toBe('missing_event');
    const empty = normalizeNotificationRecord(
      rawRecord({ structured: { v: 1, event: '   ' } }),
    );
    expect(empty?.structured).toBeNull();
    expect(empty?.degradedReason).toBe('missing_event');
  });

  it('structured 为未解析字符串 → invalid_json 兜底', () => {
    const out = normalizeNotificationRecord(
      rawRecord({ structured: '{"v":1,"event":"turn-complete"}' }),
    );
    expect(out?.structured).toBeNull();
    expect(out?.degradedReason).toBe('invalid_json');
  });

  it('structured 缺失 → no_subtext 兜底；原生给出的合法 reason 优先保留', () => {
    const noStructured = normalizeNotificationRecord(rawRecord({ structured: undefined }));
    expect(noStructured?.structured).toBeNull();
    expect(noStructured?.degradedReason).toBe('no_subtext');

    const kept = normalizeNotificationRecord(
      rawRecord({ structured: null, degradedReason: 'invalid_json' }),
    );
    expect(kept?.degradedReason).toBe('invalid_json');

    // 非法 reason 值不采纳，回退到推断
    const bogus = normalizeNotificationRecord(
      rawRecord({ structured: null, degradedReason: 'whatever' }),
    );
    expect(bogus?.degradedReason).toBe('no_subtext');
  });

  it('structured 有效时 degradedReason 强制为 null（即使原生给了值）', () => {
    const out = normalizeNotificationRecord(
      rawRecord({ degradedReason: 'invalid_json' }),
    );
    expect(out?.structured).not.toBeNull();
    expect(out?.degradedReason).toBeNull();
  });

  it('title/text/bigText 仅接受 string：缺失/空串/错误类型归一为 null', () => {
    const out = normalizeNotificationRecord(
      rawRecord({ title: 123, text: '', bigText: undefined }),
    );
    expect(out?.title).toBeNull();
    expect(out?.text).toBeNull();
    expect(out?.bigText).toBeNull();
  });

  it('完全无效 payload 返回 null：非对象/数组/null/id 缺失或空', () => {
    expect(normalizeNotificationRecord(null)).toBeNull();
    expect(normalizeNotificationRecord(undefined)).toBeNull();
    expect(normalizeNotificationRecord('str')).toBeNull();
    expect(normalizeNotificationRecord([rawRecord()])).toBeNull();
    expect(normalizeNotificationRecord({})).toBeNull();
    expect(normalizeNotificationRecord(rawRecord({ id: '' }))).toBeNull();
    expect(normalizeNotificationRecord(rawRecord({ id: 42 }))).toBeNull();
  });

  it('key 缺失回退为 id；数字字段非法归一为 0', () => {
    const out = normalizeNotificationRecord(
      rawRecord({ key: undefined, notificationId: 'x', postTime: NaN, receivedAt: null }),
    );
    expect(out?.key).toBe('n1');
    expect(out?.notificationId).toBe(0);
    expect(out?.postTime).toBe(0);
    expect(out?.receivedAt).toBe(0);
  });

  it('packageName/channelId 非 string 归一为空串', () => {
    const out = normalizeNotificationRecord(
      rawRecord({ packageName: 1, channelId: null }),
    );
    expect(out?.packageName).toBe('');
    expect(out?.channelId).toBe('');
  });
});

describe('notificationEventLabel', () => {
  it('已知事件映射中文（与文档标题映射一致）', () => {
    expect(notificationEventLabel('turn-complete')).toBe('回合完成');
    expect(notificationEventLabel('needs-input')).toBe('需要输入');
    expect(notificationEventLabel('needs-approval')).toBe('需要审批');
  });

  it('未知非空事件取原文；空/缺失/非字符串兜底「事件」', () => {
    expect(notificationEventLabel('future-event')).toBe('future-event');
    expect(notificationEventLabel('')).toBe('事件');
    expect(notificationEventLabel('   ')).toBe('事件');
    expect(notificationEventLabel(null)).toBe('事件');
    expect(notificationEventLabel(undefined)).toBe('事件');
    expect(notificationEventLabel(42 as unknown as string)).toBe('事件');
  });
});

describe('notificationDisplayText', () => {
  it('优先级：bigText > text > title > structured.event > 兜底', () => {
    expect(
      notificationDisplayText(
        record({ bigText: 'B', text: 'T', title: 'Ti', structured: { v: 1, event: 'e' } }),
      ),
    ).toBe('B');
    expect(notificationDisplayText(record({ text: 'T', title: 'Ti' }))).toBe('T');
    expect(notificationDisplayText(record({ title: 'Ti' }))).toBe('Ti');
    expect(
      notificationDisplayText(record({ structured: { v: 1, event: 'turn-complete' } })),
    ).toBe('turn-complete');
    expect(notificationDisplayText(record())).toBe('DSH 事件');
  });

  it('绝不输出 null/undefined', () => {
    const out = notificationDisplayText(record());
    expect(typeof out).toBe('string');
    expect(out.length).toBeGreaterThan(0);
  });
});

describe('notificationDegradedLabel', () => {
  it('no_subtext → 无结构化数据；其他 → 通知内容无法解析', () => {
    expect(notificationDegradedLabel('no_subtext')).toBe('无结构化数据');
    expect(notificationDegradedLabel('invalid_json')).toBe('通知内容无法解析');
    expect(notificationDegradedLabel('unknown_version')).toBe('通知内容无法解析');
    expect(notificationDegradedLabel('missing_event')).toBe('通知内容无法解析');
    expect(notificationDegradedLabel(null)).toBe('通知内容无法解析');
  });
});

describe('notificationMetaLine', () => {
  it('组合 session/turn/reason/time/cwd', () => {
    const out = notificationMetaLine(
      record({
        structured: {
          v: 1,
          event: 'turn-complete',
          session: 'session-abc',
          turn: '3',
          reason: 'question',
          time: '2026-12-14T16:20:00.000Z',
          cwd: '/home/csy/proj',
        },
      }),
    );
    expect(out).toBe(
      'session-abc · 第 3 轮 · question · 2026-12-14T16:20:00.000Z · /home/csy/proj',
    );
  });

  it('省略缺失字段；无 structured 或全字段缺失返回 null', () => {
    expect(notificationMetaLine(record({ structured: { v: 1, event: 'e', turn: '2' } }))).toBe(
      '第 2 轮',
    );
    expect(notificationMetaLine(record())).toBeNull();
    expect(notificationMetaLine(record({ structured: { v: 1, event: 'e' } }))).toBeNull();
  });
});

describe('mergeNotifications', () => {
  const mk = (id: string, postTime: number, receivedAt: number): DshNotificationRecord =>
    record({ id, postTime, receivedAt });

  it('按 id 去重，后到的 incoming 覆盖同 id', () => {
    const existing = [mk('a', 100, 100), mk('b', 200, 200)];
    const incoming = [
      record({ id: 'a', postTime: 100, receivedAt: 100, text: '覆盖后的文本' }),
      mk('c', 300, 300),
    ];
    const merged = mergeNotifications(existing, incoming);
    expect(merged.map((r) => r.id).sort()).toEqual(['a', 'b', 'c']);
    const a = merged.find((r) => r.id === 'a');
    expect(a?.text).toBe('覆盖后的文本');
    expect(merged).toHaveLength(3);
  });

  it('postTime 降序；相同 postTime 用 receivedAt 降序', () => {
    // a/z postTime 相同 → 按 receivedAt 降序：y(150) > a(100) > z(50)
    const existing = [mk('a', 100, 100), mk('z', 100, 50)];
    const incoming = [mk('m', 200, 10), mk('y', 100, 150)];
    const merged = mergeNotifications(existing, incoming);
    expect(merged.map((r) => r.id)).toEqual(['m', 'y', 'a', 'z']);
  });

  it('全等 postTime/receivedAt 时保持插入序（existing 在前，稳定）', () => {
    const existing = [mk('a', 100, 100)];
    const incoming = [mk('b', 100, 100)];
    const merged = mergeNotifications(existing, incoming);
    expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('截断 max（默认 50；显式 max 生效）', () => {
    const many: DshNotificationRecord[] = [];
    for (let i = 0; i < 60; i++) many.push(mk(`id-${i}`, i, i));
    const truncated = mergeNotifications([], many);
    expect(truncated).toHaveLength(50);
    expect(truncated[0].id).toBe('id-59'); // 降序后最新在前
    const explicit = mergeNotifications([], many, 5);
    expect(explicit).toHaveLength(5);
    expect(explicit.map((r) => r.id)).toEqual(['id-59', 'id-58', 'id-57', 'id-56', 'id-55']);
  });

  it('不修改输入数组与元素', () => {
    const existing = Object.freeze([mk('a', 100, 100)]);
    const incoming = Object.freeze([
      record({ id: 'a', postTime: 500, receivedAt: 500 }),
      mk('b', 300, 300),
    ]);
    const existingSnapshot = JSON.parse(JSON.stringify(existing));
    const incomingSnapshot = JSON.parse(JSON.stringify(incoming));
    const merged = mergeNotifications(existing, incoming);
    expect(JSON.parse(JSON.stringify(existing))).toEqual(existingSnapshot);
    expect(JSON.parse(JSON.stringify(incoming))).toEqual(incomingSnapshot);
    expect(merged).not.toBe(existing);
    expect(merged).not.toBe(incoming);
    // incoming 覆盖生效（a 取 postTime=500 的新记录）
    expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
    expect(merged[0].postTime).toBe(500);
  });

  it('忽略 null/无 id 的脏元素', () => {
    const merged = mergeNotifications(
      [record({ id: 'a' }), null as unknown as DshNotificationRecord],
      [record({ id: '' }), record({ id: 'b' })],
    );
    expect(merged.map((r) => r.id)).toEqual(['a', 'b']);
  });
});