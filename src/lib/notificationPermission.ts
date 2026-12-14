/**
 * 通知权限（POST_NOTIFICATIONS）申请。
 *
 * 背景：本机 DSH 事件 hook 经 LSPosed 模块以本 App 的包名（targetPackage=
 * com.wintersold1er.dshportal）投递通知。Android 13+（API 33+）要求 App 持有
 * POST_NOTIFICATIONS 运行期权限，否则通知被系统拦截（appops POST_NOTIFICATION: ignore）。
 * 本 App 自身不弹任何通知，申请权限只为让「以 DSH 门户身份投递」的通知不被拦截。
 */
import { PermissionsAndroid, Platform } from 'react-native';

/** 纯函数：是否需要运行期申请通知权限（仅 Android API 33+ 需要）。 */
export function shouldRequestNotificationPermission(apiLevel: number | undefined): boolean {
  return typeof apiLevel === 'number' && apiLevel >= 33;
}

/**
 * App 启动后申请一次 POST_NOTIFICATIONS。
 * 失败（用户拒绝 / never_ask_again / 原生异常）一律静默忽略——绝不抛出，
 * 绝不影响 App 任何既有功能（WebView/隧道行为零变化）。
 */
export async function requestNotificationPermission(): Promise<void> {
  // Platform.Version 在 RN 类型上是 string | number（iOS 上为 undefined）；只认数字。
  const apiLevel = Platform.Version;
  if (!shouldRequestNotificationPermission(typeof apiLevel === 'number' ? apiLevel : undefined)) {
    return;
  }
  try {
    // 结果（granted/denied/never_ask_again）无需处理：被拦截与否只取决于
    // manifest 声明 + 运行期是否授予，App 侧不据此改变任何行为。
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  } catch {
    // 静默忽略：低版本/原生模块异常都不允许波及 App 功能。
  }
}