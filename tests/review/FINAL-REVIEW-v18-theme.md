# FINAL REVIEW v18 — 设置页主题统一（白天/夜间/跟随系统）

**审查对象**：`src/state/types.ts`、`src/lib/theme.ts`、`src/App.tsx`、`src/screens/ConnectionScreen.tsx`、`src/screens/BrowseScreen.tsx` 及配套测试。
**需求**：设置页面主题统一；设置页可设置白天/夜间/跟随系统（以设置页为准）。
**审查方式**：独立 adversarial review（未参与实现）。重跑 `npx jest --silent` 与 `npx tsc --noEmit`；对 `buildThemeForceScript` 做了真实执行验证（编译 `src/lib/theme.ts` 后在最小 fake-DOM 下驱动：初始安装、DSH 主题回滚后被 observer 重新强制、重复注入幂等、无 body 时 DOMContentLoaded 兜底、observer 重复触发不死循环）。

## 真实测试输出（本次复跑）

```
$ npx jest --silent
PASS __tests__/lib/theme.test.ts
PASS __tests__/state/secrets.test.ts
PASS __tests__/lib/url.test.ts
PASS __tests__/lib/reconnect.test.ts
PASS __tests__/state/types.test.ts
PASS __tests__/lib/errors.test.ts
PASS __tests__/lib/connect.test.ts
PASS __tests__/native/tunnel.test.ts
PASS __tests__/state/storage.test.ts
PASS __tests__/BrowseScreen.test.tsx
PASS __tests__/App.test.tsx
PASS __tests__/AppAutoConnect.test.tsx
PASS __tests__/ConnectionScreen.test.tsx
PASS __tests__/AppState.test.tsx
PASS __tests__/AppReconnect.test.tsx

Test Suites: 15 passed, 15 total
Tests:       200 passed, 200 total
Snapshots:   0 total
Time:        1.875 s, estimated 2 s

$ npx tsc --noEmit
（无任何输出，0 错误）
```

## 结论

需求基本达成：设置页三选一（跟随系统/白天/夜间）已实现、即时生效、带持久化与老存档迁移；设置页/浏览页顶栏/状态栏/弹窗/横幅/占位层全部由 `themeMode` 驱动；WebView 注入 `buildThemeForceScript` 强制 DSH 页面跟随设置。注入脚本已在 fake-DOM 中实测可用（幂等、不互相改写死循环、observer 重新强制、DOMContentLoaded 兜底）。**不存在「主题设置不生效/不持久」「仍有界面不跟随」「脚本无效或抖动」「白屏/重连回归」「测试无实质断言」等 REJECT 级缺陷。**

## 证据（文件:行号）

### 1. 主题设置闭环（持久化 + 迁移）
- `src/state/types.ts:23` — `type ThemeMode = 'system' | 'light' | 'dark'`。
- `src/state/types.ts:32` — `PortalState.themeMode: ThemeMode`（注释：跟随系统/白天/夜间，默认跟随系统）。
- `src/state/types.ts:59` — `DEFAULT_STATE.themeMode = 'system'`（老存档无该字段时安全回退）。
- `src/state/types.ts:134` — `migratePortalState` 中 `obj.themeMode === 'light' || obj.themeMode === 'dark' ? obj.themeMode : 'system'`：`'system'`/老存档缺失/非法值（`'blue'`、`''`、`null`、数字）一律 → `'system'`。
- `src/state/storage.ts:12` — `loadPortalState()` 走 `migratePortalState`，解析失败返回默认值并把 error 交回调用方（不静默吞）。
- `src/App.tsx:300-310` — draft 防抖 400ms 保存（`savePortalState(draft)`），`themeMode` 随 draft 一并持久化；保存失败设置 `persistError` 并在设置页顶部横幅提示（`src/App.tsx:599` 同款 `theme.warn` 横幅 + `ConnectionScreen.tsx:353`）。
- 测试：`__tests__/state/types.test.ts:130-138` 覆盖 light/dark 保留、system 保留、缺失/非法值 → system；`:141-158` 老存档（无 themeMode）→ system 且其它字段不丢；`:165-175` 完整 v1 输入带 themeMode 保留。**断言为真实行为比较，非恒真。**

### 2. UI 全部跟随 `themeMode`（无遗漏的 useColorScheme 直导）
- `src/App.tsx:30-40` — `osScheme = useColorScheme()`；`isDark = resolveSchemeForMode(draft.themeMode, osScheme)`；全局 `theme` 对象 + `StatusBar`（`src/App.tsx:597`：`barStyle`/`backgroundColor` 均由 `isDark` 派生）。
- `src/screens/ConnectionScreen.tsx:79-84` — `useTheme(themeMode='system')` 内部用 `resolveSchemeForMode(themeMode, osScheme)`；`src/screens/ConnectionScreen.tsx:111` `const theme = useTheme(draft.themeMode)` —— 设置页整页（输入框 placeholderTextColor、FieldLabel、ErrorText、主按钮等）均走该 theme。
- `src/screens/BrowseScreen.tsx:90-93` — `resolveSchemeForMode(themeMode, osScheme)`；顶栏状态条、错误页、拦截横幅、重连提示卡、占位层（`style.backgroundColor=theme.bg`，`:393`–`:397`）、`WebView.containerStyle/style` 均走该 theme（`:335`/`:339`/`:342`）。
- 全仓库 `useColorScheme` 仅出现在 `src/App.tsx:30`、`src/screens/ConnectionScreen.tsx:80`、`src/screens/BrowseScreen.tsx:90`，三处均与 `resolveSchemeForMode` 组合；**没有任何地方用 `useColorScheme()` 直接决定颜色**。
- App 模态框（TOFU 指纹/mismatch 确认）与横幅（`src/App.tsx:599-719`）均使用 `theme.*` 变量，跟随模式。

### 3. 「跟随系统」即时生效路径
- `src/App.tsx:30-31` + `src/screens/BrowseScreen.tsx:90-93` — `useColorScheme()` 变化触发重渲染。
- `src/screens/BrowseScreen.tsx:137-146` — `useEffect(..., [scheme])` 在 scheme 变化时 `injectJavaScript(themeScript + ';true;')`，带 try/catch 与 promise catch。`scheme` 由 `resolveSchemeForMode(themeMode, osScheme)` 派生，系统色调切换 → scheme 变 → 重新注入强制脚本。
- 设置页切换即改 `draft`（`src/App.tsx:611` `onChangeDraft={setDraft}`）→ 立即重渲染 + 400ms 后持久化。**设置即时生效。**

### 4. `buildThemeForceScript` 深审
实现见 `src/lib/theme.ts:40-146`。验证要点与结果：
- **契约一致性**：`html.style.colorScheme`（`:61`）、`html.dataset.dsThemeSource` / `setAttribute('data-ds-theme-source', scheme)`（`:62-69`）、`body.toggleAttribute('data-ds-dark-theme', true/false)`（`:76`/`:78`），与 vectr note #28 约定的 DSH 契约（`html.style.colorScheme`、`html[data-ds-theme-source]`、`body[data-ds-dark-theme]`，boot 脚本 `dataset.dsThemeSource` + `toggleAttribute`）一致。
- **不死循环/抖动（已实测）**：`apply()` 只在「当前值 ≠ 目标」时写入（`:61-62`、`:73-79`、`:93-95`），observer 回调再次触发时无写 → 终止。fake-DOM 实测：fresh 安装 observer 1 条（html + body 共 2 条 observation）、DSH 回滚后 observer 重新强制回 portal 色调、10 次重复触发不挂起。
- **重复注入幂等（实测）**：`window.__dshPortalForceTheme` 持有 `{scheme, observer, bodyObserved}`；重复注入走 `:118-125` — 仅更新 scheme、`installBodyObserver`（`bodyObserved` 防重复注册）、立即 apply。实测：重注入后仍同一 observer 对象、无新 observer、`bodyObserved` 保留。
- **body 未就绪**：`:127-141` — body 存在则立即安装 body observer；否则挂 `DOMContentLoaded`（`:134-137`）后安装 + apply。fake-DOM 实测（延迟 body）：DOMContentLoaded 触发后 body observer 安装、dark 属性写入。
- **401 登录页**：`onHttpError` 处理不隐藏 WebView/不卸载（`BrowseScreen.tsx:370-376`），保持原样呈现；注入脚本会为 401 页面设置 inline `colorScheme`（覆盖该页的 `color-scheme: light dark`），页面仍可渲染；主色/背景按 portal 色调预铺。功能上不破坏（不拦截、不隐藏、不卸载），但「跟随系统」在 401 页面上等价于 portal 解析后的方案（详见问题清单 P3）。
- **页面切换/重加载**：`injectedJavaScriptBeforeContentLoaded={themeScript}`（`BrowseScreen.tsx:350`）在每次文档加载时注入；同页重复注入幂等；导航卸载时 JS 上下文随页面销毁，无 observer 泄漏。
- **与 DSH 自身主题设置冲突**：portal 强制胜出（observer 观察 html/body 变化后重新应用 portal 方案）；不提示用户。这是设计决策（需求：以设置页为准），属预期行为，但未在 UI 中明确声明「DSH 设置的主题将被覆盖」（仅有「同时应用到 DSH 页面」一句）。
- **安全**：脚本只有常量 scheme（`'light'|'dark'`）与固定预铺颜色（`#0b0f14`/`#f2f5f9`）插值，无用户输入、无外部内容、无 eval、无网络副作用、无 postMessage（`theme.ts:26-38` 注释与 `:1-38` 实现均确认；测试断言 `.not.toContain('postMessage'/'fetch('/'eval('/'import('/'require('/'ReactNativeWebView')'`）。无 XSS/越权风险。
- **白屏保护**：`:41-48` 预铺 `<style data-dsh-theme-preload>`（`html,body{background-color:<portal 色>}`），按当前 scheme 选色。实测（fake-DOM）：dark → `#0b0f14`，light → `#f2f5f9`。

### 5. 白屏修复是否完整保留
- `BrowseScreen.tsx:331-341` — `containerStyle.backgroundColor=theme.bg` + `style={{backgroundColor: theme.bg, opacity: webviewReady ? 1 : 0}}` + `renderLoading={() => <View />}`。
- `BrowseScreen.tsx:104-123` — `url`/`reloadKey` 变化时置 `webviewReady=false`（占位层重新出现）。
- `BrowseScreen.tsx:390-397` — `webview-placeholder`（testID + nativeID）用 `theme.bg`。
- `BrowseScreen.tsx:381-385` — `onLoadEnd` 置 `webviewReady=true` 并兜底再注入。
- `BrowseScreen.tsx:377-380` — `onRenderProcessGone` 置 `webviewReady=false`（占位层回来，避免停在空白界面）。
- 测试：`__tests__/BrowseScreen.test.tsx:459-508` — 初始渲染 containerStyle/style/占位三者背景色一致；`reloadKey` 变化后占位重现且 opacity=0；重试后占位重现 + opacity=0。**真实行为断言。**

### 6. 旧功能桥移除的影响
- 旧 `pageScheme`/`onMessage`/postMessage 桥已全面移除（`__tests__/BrowseScreen.test.tsx` 也相应断言脚本不含 `postMessage`/`ReactNativeWebView`）。
- `src/lib/theme.ts:152-168` `parseThemeMessage` 与 `:171-175` `resolveChromeScheme` 仍被导出，但**在 `src/` 中已无调用方**（仅测试引用）。不影响重连/自动重连：`src/App.tsx:300-310` 持久化、`:321-...` 自动重连状态机、`BrowseScreen.tsx:137-146` 健康检查均未被误删；回归测试（AppReconnect/AppAutoConnect/AppState/AppState.test 等）全部通过。

### 7. 测试质量
- `__tests__/lib/theme.test.ts:72-99` — `resolveSchemeForMode`：light/dark 模式无视系统（4 组断言）、system 模式按 `osScheme==='light'` 判定，`null/undefined/''/'anything-else'` → dark。**有实质断言。**
- `__tests__/lib/theme.test.ts:100-145` — `buildThemeForceScript` 只做字符串包含断言（`toContain('colorScheme'/'data-ds-theme-source'/'data-ds-dark-theme'/'data-dsh-theme-preload'/'#0b0f14'/'#f2f5f9')`）；不执行脚本。这是**弱测试**（`toContain('toggleAttribute')` 也会过），但纯函数逻辑已被覆盖，且我在外部用 fake-DOM 实际执行了脚本（见上）— 实测通过。
- `__tests__/ConnectionScreen.test.tsx:342-417` — 真实渲染、真实点击（`btn.props.onPress()`）、断言 `onChangeDraft` payload 与选中态样式（light 选为 `#0b6bcb`、system 未选 `#ffffff`；dark 选 `#4da6ff`、light 未选 `#151c24`）+ 选中态说明句。**实质断言。**
- `__tests__/BrowseScreen.test.tsx:292-342` — 真实渲染（stub WebView 透传 props + `useImperativeHandle`），断言 `injectedJavaScriptBeforeContentLoaded` 脚本含对应 scheme 的预铺色/契约属性，且不含 postMessage/ReactNativeWebView。`H3`（`:387-407`）断言顶栏 `#151c24` 暗色背景 + 脚本 `#0b0f14`。**实质断言。**
- `__tests__/App.test.tsx:43-60` — 断言全局 `StatusBar` 渲染且 `barStyle='dark-content'`、`backgroundColor='#f2f5f9'`（jest 默认 light）。**实质。**

### 8. 用户体验
- 设置页 `外观主题` 块（`ConnectionScreen.tsx:310-348`）在主视图顶部、**不需要展开高级设置**即可见；三个分段按钮带 `testID/nativeID='theme-mode-{system,light,dark}'`、`accessibilityRole='button'`、`accessibilityLabel`、`accessibilityState={{selected}}`；选中态高亮（accent 背景 + 白字）。可访问、可发现。
- 「同时应用到 DSH 页面」（`:347-348`）说明准确（强制脚本注入 BrowseScreen 的 WebView）。
- 切换后：设置页立即重渲染；浏览页顶栏/状态条/占位层立即重渲染；WebView 经 `injectJavaScript` 重新注入（scheme 变化时）。无主动闪烁机制（无 fade/spinner 掩盖），但 portal 预铺背景与 WebView 预铺色一致，降低闪烁。
- 系统色调变化时：三处（App/ConnectionScreen/BrowseScreen）均经 `useColorScheme()` 重渲染；BrowseScreen 经 `[scheme]` effect 重新注入。**即时。**

## 问题清单

- **CRITICAL**：无。
- **HIGH**：无。
- **MEDIUM**：
  - P1：`buildThemeForceScript` 的自动化测试只是字符串包含断言，从不执行脚本（`__tests__/lib/theme.test.ts:100-145`）。实际执行验证仅靠本次人工 fake-DOM 驱动（本次为手工验证，非回归套件）。建议补一个 JSDOM/fake-DOM 执行型测试，锁住「幂等 + observer 重新强制 + body 未就绪 DOMContentLoaded 兜底」。不阻塞本次裁决：纯函数逻辑已测试覆盖，我已人工验证实际执行行为。
  - P2：注入脚本每次页面加载都会尝试强制 portal 色调，与 DSH 自身 boot 脚本的写入竞争（脚本先写，DSH boot 再写，observer 的微任务回调才重新强制）。实际效果：打开页面时最多一帧 DSH 原生色调，被 inline 样式 `html[data-ds-theme-source]`/`colorScheme` 在同帧前覆盖，再由 observer 兜底；白屏保护靠预铺样式。**目前不阻塞**（预铺背景 + 保留白屏修复已覆盖主路径），但 DSH 原生实现若做了 `<style>:root{color-scheme:...}</style>`，其 `body{background-color}` / `:root` 规则在等同 specificity 且领先顺序时会短暂胜出（来自 DSH 自身风格），预铺仅保护加载阶段。建议将预铺样式置为 DSH 自身样式之后（或 `!important`）以保更强兜底。
- **LOW**：
  - P3：401 登录页用 `color-scheme: light dark` 跟随系统（vectr note #28），但 portal 强制脚本会把 inline `colorScheme` 固定为 portal 解析后的 scheme，401 页面的系统跟随行为被覆盖。功能上不破坏（页面照常可显示、不拦截），但与「跟随系统」的直观预期不完全一致。建议：若需让登录页始终跟系统，可在 401 时不强制或注入 `color-scheme: light dark`。
  - P4：`src/screens/BrowseScreen.tsx:36-38` 顶部注释仍描述旧 postMessage 桥（「通过 ReactNativeWebView.postMessage 上报」），与现有注入逻辑（injectedJavaScriptBeforeContentLoaded + injectJavaScript）已不符——文档漂移。
  - P5：`parseThemeMessage`（`theme.ts:152-168`）与 `resolveChromeScheme`（`:171-175`）在 `src/` 中已无调用方，仅测试引用。可删除或在文档中标注为兼容性遗留。
  - P6：`BrowseScreen.tsx:385` `onLoadEnd` 中 `webViewRef.current?.injectJavaScript(themeScript + ';true;')` 无 try/catch 与 `.catch()`（主流程中通常不崩，但 WebView 已挂载异常时较之前 effect 的写法不一致）。动作：低风险。
  - P7：设置页未明确告知用户 DSH 页面设置将被 portal 覆盖（仅有「同时应用到 DSH 页面」一句话）。可加一句「DSH 页面跟随本页设置」以避免误导。
  - P8：`DEFAULT_STATE`/`migratePortalState` 把 `obj.version !== 1` 的老存档整体丢弃为默认（`types.ts:97-98`）；这是既有行为，不因本次改动扩大，不做 REJECT。

## 需求达成度

- 设置页可设置白天/夜间/跟随系统：**达成**（`ConnectionScreen.tsx:310-348`，真实点击驱动 `setDraft`，真实测试覆盖）。
- 持久化与老存档兼容：**达成**（`storage.ts:12` + `types.ts:134` + `App.tsx:300-310`；测试 `types.test.ts:130-175` 覆盖）。
- 设置页/浏览页顶栏/状态栏/弹窗/横幅/占位层全跟随：**达成**（三处 `resolveSchemeForMode`；全仓无遗漏 `useColorScheme` 直导）。
- 「跟随系统」即时生效（App/BrowseScreen 重渲染 + WebView 重新注入）：**达成**（effect on `[scheme]`；`useColorScheme` 触发重渲染）。
- WebView 强制 DSH 页面主题：**达成（实测）**（buildThemeForceScript 的幂等、observer 重新强制、DOMContentLoaded 兜底均已实测验证）。
- 白屏修复保留：**达成**（opacity/占位层/renderLoading/预铺色 + 401 不卸载）。
- 自动重连/主题桥移除回归：**未发现回归**；旧 postMessage 桥被整页替换为 force 脚本 + 页面不再上报。

## 未验证事项

- 真实 DSH 页面（127.0.0.1:3080 或生产宿主）的主题强制未在设备/真实 WebView 中验证：本次只做了 fake-DOM 实测 + 单测。DSH 自身 boot 脚本 / MutationObserver 的帧级配合、以及 `color-scheme: light dark` 在 401 页面上的表现，需要真机确认。
- 多帧抖动（DSH boot 与 portal 强制脚本之间的微任务/渲染竞争）在真实 WebView 中未测。
- iOS/安卓平台差异未验证（当前环境仅 jest + fake-DOM）。

## 最终裁决

VERDICT: APPROVE
