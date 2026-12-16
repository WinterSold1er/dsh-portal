/**
 * DSH 事件通知的纯函数层：归一化、文案映射、显示文本与列表合并。
 *
 * 数据来源（docs/NOTIFICATIONS.md）：本机 DSH hook 经 LSPosed 模块以本 App 包名
 * 投递系统通知，App 通过 NotificationListenerService（通知使用权）只读消费；
 * 原生模块 DSHNotifications 把监听到的通知整理为 DshNotificationRecord 交给 JS。
 *
 * 本模块是纯函数、无 React Native 运行时副作用：绝不假设原生/事件 payload
 * 一定合法，所有字段都做防御性归一化；完全无效的 payload 返回 null。
 */

/**
 * 结构化事件（协议 v1，解析后的形状）。可选字段只在有值时存在。
 * 原生侧载体：隐藏通知 extra `dsh.meta`（模块写入）；旧投递把协议 JSON
 * 放 `android.subText` 时走 legacy 回退（原生 StructuredDataParser 处理）。
 */
export interface DshStructuredEvent {
  v: 1;
  event: string;
  session?: string;
  turn?: string;
  reason?: string;
  time?: string;
  cwd?: string;
}

/**
 * 降级原因（固定词表，原生/JS/持久化三端共享，不随载体迁移改名）：
 * 无结构化数据（no_subtext）/ JSON 解析失败 / 未知协议版本 / 缺少必填 event。
 */
export type DshDegradedReason =
  | 'no_subtext'
  | 'invalid_json'
  | 'unknown_version'
  | 'missing_event';

const DEGRADED_REASONS: readonly string[] = [
  'no_subtext',
  'invalid_json',
  'unknown_version',
  'missing_event',
];

/** 一条已归一化的 DSH 事件通知。 */
export interface DshNotificationRecord {
  id: string;
  key: string;
  packageName: string;
  channelId: string;
  notificationId: number;
  postTime: number;
  receivedAt: number;
  title: string | null;
  text: string | null;
  bigText: string | null;
  structured: DshStructuredEvent | null;
  degradedReason: DshDegradedReason | null;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

/** 仅接受非空 string；缺失/空串/其他类型一律归一为 null。 */
function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** 仅接受有限数字；其他类型/NaN/Infinity 归一为 fallback。 */
function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function validDegradedReason(value: unknown): DshDegradedReason | null {
  return typeof value === 'string' && DEGRADED_REASONS.includes(value)
    ? (value as DshDegradedReason)
    : null;
}

/**
 * 归一化 structured（协议 v1；原生来自 `dsh.meta` extra，legacy 回退旧版 subText JSON）：
 * - 仅当 raw 为对象且 v === 1 且 event 为非空字符串时保留；
 * - 可选字段（session/turn/reason/time/cwd）只保留非空 string（trim 后）；
 * - turn 协议允许 int（纯 ASCII 数字）或 string，统一归一为 string 以容错；
 * - 其他情况返回 null（由调用方决定降级原因）。
 */
function normalizeStructured(raw: unknown): DshStructuredEvent | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  if (obj.v !== 1) return null;
  const event = typeof obj.event === 'string' ? obj.event.trim() : '';
  if (!event) return null;

  const structured: DshStructuredEvent = { v: 1, event };
  const stringFields = ['session', 'reason', 'time', 'cwd'] as const;
  for (const field of stringFields) {
    const text = optionalText(obj[field]);
    if (text !== null) structured[field] = text;
  }
  // turn：数字（协议 int 形态）或字符串都接住，统一为 string；空串省略。
  const turn = obj.turn;
  if (typeof turn === 'number' && Number.isFinite(turn)) {
    structured.turn = String(turn);
  } else {
    const turnText = optionalText(turn);
    if (turnText !== null) structured.turn = turnText;
  }
  return structured;
}

/**
 * structured 无效且原生未给出合法 degradedReason 时的兜底推断：
 * - 对象但 v !== 1 → unknown_version；
 * - 对象且 v === 1 但 event 缺失/空 → missing_event；
 * - 字符串（未解析的原始协议 JSON 之类）→ invalid_json；
 * - 其余（缺失/null）→ no_subtext。
 */
function inferDegradedReason(rawStructured: unknown): DshDegradedReason {
  const obj = asRecord(rawStructured);
  if (obj) {
    if (obj.v !== 1) return 'unknown_version';
    const event = typeof obj.event === 'string' ? obj.event.trim() : '';
    if (!event) return 'missing_event';
  }
  if (typeof rawStructured === 'string') return 'invalid_json';
  return 'no_subtext';
}

/**
 * 归一化原生（getNotifications / DSHNotificationPosted 事件）payload。
 * 必填：id 非空 string，否则视为完全无效返回 null；
 * 其余字段按类型清洗（缺失/非法 → 合理兜底），绝不抛出。
 */
export function normalizeNotificationRecord(raw: unknown): DshNotificationRecord | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!id) return null;

  const keyRaw = typeof obj.key === 'string' ? obj.key.trim() : '';
  const structured = normalizeStructured(obj.structured);
  let degradedReason = validDegradedReason(obj.degradedReason);
  if (structured) {
    // structured 有效时 degradedReason 必须为 null（原生契约）。
    degradedReason = null;
  } else {
    degradedReason = degradedReason ?? inferDegradedReason(obj.structured);
  }

  return {
    id,
    key: keyRaw !== '' ? keyRaw : id,
    packageName: typeof obj.packageName === 'string' ? obj.packageName : '',
    channelId: typeof obj.channelId === 'string' ? obj.channelId : '',
    notificationId: finiteNumber(obj.notificationId, 0),
    postTime: finiteNumber(obj.postTime, 0),
    receivedAt: finiteNumber(obj.receivedAt, 0),
    title: optionalText(obj.title),
    text: optionalText(obj.text),
    bigText: optionalText(obj.bigText),
    structured,
    degradedReason,
  };
}

/**
 * 事件中文标签（与 docs/NOTIFICATIONS.md §3.4 标题映射一致）：
 * turn-complete → 回合完成；needs-input → 需要输入；needs-approval → 需要审批；
 * 未知非空事件取原文；空/缺失 → 「事件」。
 */
export function notificationEventLabel(event: string | undefined | null): string {
  const e = typeof event === 'string' ? event.trim() : '';
  if (!e) return '事件';
  if (e === 'turn-complete') return '回合完成';
  if (e === 'needs-input') return '需要输入';
  if (e === 'needs-approval') return '需要审批';
  return e;
}

/**
 * 通知显示文本：优先 bigText（完整正文）→ text → title →
 * structured.event（原文事件名）→ 兜底「DSH 事件」。绝不返回 null/undefined。
 */
export function notificationDisplayText(record: DshNotificationRecord): string {
  if (!record || typeof record !== 'object') return 'DSH 事件';
  if (record.bigText) return record.bigText;
  if (record.text) return record.text;
  if (record.title) return record.title;
  const event = record.structured?.event;
  if (typeof event === 'string' && event.trim() !== '') return event;
  return 'DSH 事件';
}

/** 降级提示文案：no_subtext → 「无结构化数据」；其他 → 「通知内容无法解析」。 */
export function notificationDegradedLabel(
  reason: DshDegradedReason | null | undefined,
): string {
  return reason === 'no_subtext' ? '无结构化数据' : '通知内容无法解析';
}

/**
 * 结构化元信息行（session · 第 N 轮 · reason · time · cwd）；
 * 无 structured 或全部字段缺失时返回 null。供 UI 组合显示，可测。
 */
export function notificationMetaLine(record: DshNotificationRecord): string | null {
  const s = record?.structured;
  if (!s) return null;
  const parts: string[] = [];
  if (s.session) parts.push(s.session);
  if (s.turn) parts.push(`第 ${s.turn} 轮`);
  if (s.reason) parts.push(s.reason);
  if (s.time) parts.push(s.time);
  if (s.cwd) parts.push(s.cwd);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * 合并通知列表：按 id 去重（后到的 incoming 覆盖同 id），
 * postTime 降序（相同 postTime 用 receivedAt 降序，稳定排序），截断 max。
 * 不修改输入数组/元素。
 */
export function mergeNotifications(
  existing: readonly DshNotificationRecord[],
  incoming: readonly DshNotificationRecord[],
  max = 50,
): DshNotificationRecord[] {
  const byId = new Map<string, DshNotificationRecord>();
  const accept = (r: DshNotificationRecord | null | undefined) => {
    if (!r || typeof r !== 'object') return;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!id) return;
    byId.set(id, r); // Map.set 对同 key 即「后到覆盖先到」
  };
  if (Array.isArray(existing)) existing.forEach(accept);
  if (Array.isArray(incoming)) incoming.forEach(accept);

  const merged = Array.from(byId.values());
  merged.sort((a, b) => {
    const pt = b.postTime - a.postTime;
    if (pt !== 0) return pt;
    return b.receivedAt - a.receivedAt; // Array.sort 稳定：全等保持插入序
  });

  const limit = Number.isFinite(max) ? Math.max(0, Math.floor(max)) : 50;
  return merged.slice(0, limit);
}
