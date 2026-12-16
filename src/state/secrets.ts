import { getSecret, setSecret, deleteSecret } from '../native/tunnel';

/** 秘密键名固定；秘密只在用户勾选「记住秘密」时写入原生加密存储。 */
export const SECRET_KEYS = {
  password: 'secret.ssh.password',
  privateKey: 'secret.ssh.privateKey',
  passphrase: 'secret.ssh.passphrase',
} as const;

export type SecretKeyName = keyof typeof SECRET_KEYS;

export interface Secrets {
  password: string;
  privateKey: string;
  passphrase: string;
}

export const EMPTY_SECRETS: Secrets = { password: '', privateKey: '', passphrase: '' };

/** 内存回退存储（仅会话内有效）。 */
const memoryStore = new Map<string, string>();

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 清空内存秘密（测试/调试用；不触碰原生存储）。 */
export function clearInMemorySecrets(): void {
  memoryStore.clear();
}

/**
 * 读取秘密。remember=true → 从原生存储读取（失败逐键降级为空字符串并记警告）；
 * remember=false → 只从内存读取。绝不抛出。
 */
export async function loadSecrets(
  remember: boolean,
): Promise<{ secrets: Secrets; warnings: string[] }> {
  if (remember) {
    const warnings: string[] = [];
    const names = ['password', 'privateKey', 'passphrase'] as const;
    const values = await Promise.all(
      names.map(async (name) => {
        const key = SECRET_KEYS[name];
        try {
          return await getSecret(key);
        } catch (e) {
          warnings.push(`读取秘密失败（${key}）：${errMsg(e)}`);
          return null;
        }
      }),
    );
    return {
      secrets: {
        password: values[0] ?? '',
        privateKey: values[1] ?? '',
        passphrase: values[2] ?? '',
      },
      warnings,
    };
  }
  return {
    secrets: {
      password: memoryStore.get(SECRET_KEYS.password) ?? '',
      privateKey: memoryStore.get(SECRET_KEYS.privateKey) ?? '',
      passphrase: memoryStore.get(SECRET_KEYS.passphrase) ?? '',
    },
    warnings: [],
  };
}

/**
 * 保存秘密。remember=true → 写入原生存储；remember=false → 仅写内存，
 * 并尽力删除原生存储中可能的旧秘密。返回警告列表（不因单键失败而中断保存其他键）。
 */
export async function saveSecrets(
  remember: boolean,
  secrets: Secrets,
): Promise<string[]> {
  const names = ['password', 'privateKey', 'passphrase'] as const;
  if (remember) {
    const warnings: string[] = [];
    await Promise.all(
      names.map(async (name) => {
        const key = SECRET_KEYS[name];
        try {
          await setSecret(key, secrets[name]);
        } catch (e) {
          warnings.push(`保存秘密失败（${key}）：${errMsg(e)}`);
        }
      }),
    );
    return warnings;
  }

  // 不记住：仅内存保留；尽力清除原生存储中可能遗留的旧秘密
  memoryStore.set(SECRET_KEYS.password, secrets.password);
  memoryStore.set(SECRET_KEYS.privateKey, secrets.privateKey);
  memoryStore.set(SECRET_KEYS.passphrase, secrets.passphrase);
  const warnings: string[] = [];
  await Promise.all(
    names.map(async (name) => {
      const key = SECRET_KEYS[name];
      try {
        await deleteSecret(key);
      } catch (e) {
        warnings.push(`清理持久化秘密失败（${key}）：${errMsg(e)}`);
      }
    }),
  );
  return warnings;
}
