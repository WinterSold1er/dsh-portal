import { loadState, saveState } from '../native/tunnel';
import { migratePortalState, PortalState } from './types';

/**
 * 从原生 saveState/loadState 加载配置。
 * 解析/迁移失败不抛出，返回带 error 的结果（默认值兜底）；
 * 返回的 state 始终是 version 1 的合法形状。
 */
export async function loadPortalState(): Promise<{ state: PortalState; error: string | null }> {
  try {
    const raw = await loadState();
    if (!raw) return { state: migratePortalState(null), error: null };
    const parsed = JSON.parse(raw) as unknown;
    return { state: migratePortalState(parsed), error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { state: migratePortalState(null), error: message };
  }
}

/** 保存配置。失败时向外抛出（由调用方决定如何提示）。 */
export async function savePortalState(state: PortalState): Promise<void> {
  await saveState(JSON.stringify(state));
}
