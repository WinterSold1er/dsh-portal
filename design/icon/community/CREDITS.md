# 鲸鱼娘图标 — 素材与署名

本文件记录 `design/icon/` 中「社区鲸鱼娘」图标（dsh-portal Android 启动图标）所使用的素材来源、作者与许可。

## 使用素材

| 项 | 内容 |
|---|---|
| 素材文件 | `design/icon/community/candidates/sheets-illustration-whale-maid.png` |
| 尺寸 | 1152 × 2048（原始为白底导出；仓库标注为 RGBA「透明底」，实测为白底、alpha 全 255，本次在处理中通过边缘 flood-fill 去白背景得到透明 alpha） |
| 来源页 | https://github.com/lmy414/ai-chan-sheets |
| 直接图片 URL | https://raw.githubusercontent.com/lmy414/ai-chan-sheets/main/参考图/03_DeepSeek大_溟月/原始_立绘_溟月女仆.png |
| 备选素材 | `agwiki-short-dress-color.png`、`agwiki-long-dress-color.png`（1024×1536，白底，未直接采用） |

## 作者

- 角色原作：ZipZipPipe（胖次狐，B 站 opus 相关原帖，链接待逐条核实，见 MANIFEST 不确定项）
- 角色原型：上善无形「溟月」（B 站）
- 本工程的裁切 / 重排 / 着色 / 导出：dsh-portal 图标重设计工作流（本文件所在成员 icon-community-2）

## 许可 / 使用限制

- 上游仓库（ai-chan-sheets）对本图**未逐图明确许可**；社区口径为 **CC BY-NC-SA 4.0 非商业使用**（仓库整理作者与条款见 MANIFEST / ai-chan-sheets 仓库 RIGHTS.md）。
- **仅用于个人 / 非商业用途**（dsh-portal 个人 App 启动图标）。
- 改编成品（本图的裁切、重排、合成与缩放）按 CC BY-NC-SA 4.0 口径**共享相同方式**，与原作署名一并保留；不得用于商业用途。
- ⚠️ 原作逐图许可未在仓库明确逐图标注，未获 ZipZipPipe / 上善无形 的逐图书面许可；使用前请联系原作者确认，或保留署名并暂缓发布。**此为 MANIFEST「不确定项 / 待核实」中的待确认风险项，使用者应自行核实后再对外发布。**

## 修改说明

1. 从原图裁切**头部 + 肩部胸像**（保留白发女仆头饰、蓝发、鲸鳍耳、脸部表情、上肩部）；图片实测为白底，通过边缘洪水填充（thresh≈28）将背景转透明，白色围裙/领口/飘带等内部白衣颜色得以保留。
2. 将**鲸尾**从原图右下区域（x≈862–1152, y≈970–1312）切出，通过连通分量去除 dress 残片（仅保留最大连通分量，约 33,720 px），并加底部淡入。
3. 重组为 **variant B** 构图（见上文选用）：胸像居中 + 鲸尾在头顶后方呈弧形（鲸尾像光环一样展开）。
4. 使用深海军蓝圆角方（`#0B0F14 → #111C2E` 对角渐变）+ 淡淡的 DeepSeek 蓝 / 青紫门户光晕作背景；角色色彩保留原图，未做过度调色。
5. 导出 Android 图标（ic_launcher / ic_launcher_round：48/72/96/144/192；ic_launcher_foreground / ic_launcher_monochrome：108/162/216/324/432，前者为中央 66% 安全区适配，后者为白色单色剪影）。
6. 不确定项（见 MANIFEST）：B 站原帖直接图片 API 未能逐条核实（仓库 READ/引用逐图许可缺失）；上游原帖许可未逐图标注。

## 不确定项

- ZipZipPipe / 上善无形 两人的逐图许可未在仓库明确逐图标注；本文件按仓库社区口径与 MANIFEST 记录的「原作权利归原作者 + 仓库补全 CC BY-NC-SA 4.0」注明并提示风险。
- 本图在实际处理中去除了白底并合成了新背景、重新裁切与重排鲸尾；角色原作风格与形象均未被再次创作。

## 修改说明（本轮，覆盖上节旧方案）

本轮重设计基于用户反馈（不要头后那个像枕头一样的东西；图标不能大部分是黑色），对旧版「variant B + 深海军蓝背景 + 头顶后方鲸尾」方案进行取代：

1. **去除头后鲸尾/枕状物**：旧版将鲸尾重排到头顶后方、像巨大的枕头一样展开——本轮彻底去除该部分，不再合成任何头后鲸尾或光环状鲸尾；角色仅呈现白发女仆头饰、蓝发、鲸鳍耳（鲸纹鳍耳）、脸部表情与上肩部。
2. **放大胸像**：重裁切头部+肩部胸像，角色占画面约 75–85%（头饰顶部贴近上边距），不再放大后保留大片空背景。
3. **亮色高饱和背景**：不再使用深海军蓝/黑色大背景；采用了三套亮色方案（A 天蓝渐变 #6FD0FF→#2F6BFF + 中心白径向光晕；B DeepSeek 蓝 #5E7CFD→#3B55E0 + 细白环 + 白星点；C 青蓝 #7DD3FC→#38BDF8 + 白光晕），**最终采用方案 A**。48px 下脸/白头饰/蓝发/鲸鳍耳一眼可辨。
4. **图标重排**：Android 图标重渲染（ic_launcher / ic_launcher_round：48/72/96/144/192，高饱和圆角方/圆形；ic_launcher_foreground / ic_launcher_monochrome：108/162/216/324/432，前者为透明背景居中安全区、后者为白色单色剪影）。自适应图标背景由 `values/ic_launcher_background.xml` 更改为高亮蓝 `#3E8DFF`（旧 `#0B0F14`），anydpi v26 XML 改指向新矢量渐变 drawable（`drawable/ic_launcher_background.xml`，#6FD0FF→#2F6BFF 垂直渐变）。
5. 所有旧「深海军蓝 / 头后鲸尾」的导出文件已覆盖替换（ic_launcher*.png 全分辨率）；旧草稿文件（whale-icon-drafts/）保留作为历次设计记录，未删除。
