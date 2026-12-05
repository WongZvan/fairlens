# 模块导航总表（29 模块单元 = feat 分支粒度）

> 状态图例：⬜未开始 ｜ 🔄进行中（标注 feat 分支）｜ ✅已收口（标注 commit）。收口=回填模块文件"实现要点"+本表+STATE.md（DoD 的一部分）。三原则：契约先行/风险前置/依赖驱动+垂直可用；并行对见 docs/01 §3.5。

| # | 模块 | 面归属 | 状态 | 细节文件 | feat 分支 |
|---|---|---|---|---|---|
| m0.1 | Monorepo+CI 门禁（六 job） | 共享 | ✅ 872b440（2026-11-21 补 coverage/e2e/SHA pin） | [m0/m0.1-monorepo-ci.md](m0/m0.1-monorepo-ci.md) | feat/m0-scaffold |
| m0.2 | shared 全契约+单测 | 共享 | ✅ 872b440 | [m0/m0.2-shared-contracts.md](m0/m0.2-shared-contracts.md) | feat/m0-scaffold |
| m0.3 | desktop 应用壳 | 共享 | ✅ 872b440（2026-11-05 主窗 min 960×640） | [m0/m0.3-desktop-shell.md](m0/m0.3-desktop-shell.md) | feat/m0-scaffold |
| m0.4 | keygen init+契约冻结 | 共享 | ✅ 872b440 | [m0/m0.4-keygen-contract.md](m0/m0.4-keygen-contract.md) | feat/m0-scaffold |
| m1.1 | UI 可点击打样（含激活门/设置壳，九轮反馈） | 基础 | ✅ 4f3b4b7（收口回填；实现提交=764e7ef；待最终过目） | [m1/m1.1-ui-mockup.md](m1/m1.1-ui-mockup.md) | feat/m1-ui-mockup |
| m1.2 | 模板数据层（3 套+printCSS） | 基础 | ✅ 64478c6（2026-11-05 预览纸面/字体扩展 #117） | [m1/m1.2-template-data.md](m1/m1.2-template-data.md) | feat/m1.2-template-data |
| m1.3 | Tiptap 节点+blockId | 基础 | ✅ 9066395（收口回填；实现提交=005bd16；2026-11-05 预览节点扩展 #117） | [m1/m1.3-tiptap-nodes.md](m1/m1.3-tiptap-nodes.md) | feat/m1.3-tiptap-nodes |
| m1.4 | 画布渲染（权限矩阵/粘贴归一化） | 基础 | ✅ 67a4cb0（2026-11-05 预览 NodeView 扩展 #117；背景层 #86 延后 m2.3） | [m1/m1.4-canvas.md](m1/m1.4-canvas.md) | feat/m1.4-tail（已并入） |
| m1.5 | 树/快捷键/命令面板/Ctrl+F | 基础 | ✅ 92b4cad（收口回填；实现提交=5db0e3a；+2026-11-05 大纲折叠/雷达/模板工具栏与 #118 完整树；#126 Ctrl+F 内联查找已落地；#127 键盘契约与 `?` 速查表；四次打磨：模板按钮箭头随悬停） | [m1/m1.5-tree-shortcuts.md](m1/m1.5-tree-shortcuts.md) | feat/m1.5-tree-shortcuts |
| m1.6 | 持久层+快照+关闭保护 | 基础 | ✅ deb5d6a（真机冒烟自动部分已过；人工验收项见 STATE 悬挂⑤） | [m1/m1.6-persist-snapshot.md](m1/m1.6-persist-snapshot.md) | feat/m1.6（已并入） |
| m1.7 | 导入管线（LLM 接入点留 m3.5） | 基础 | 🔄 业务实现完成，待 codex 复核（2026-12-01；#132/#133 修订；§15 11 PASS/1 部分/3 待真窗；15.11 OS 拖入；15.6 PDF 已验证，Word=M5 不计入；ADR #130） | [m1/m1.7-import.md](m1/m1.7-import.md) | feat/m1.7-import |
| m1.8 | 简历库首页 | 基础 | ✅ 收口（9174ce2；§14.0–14.6 真窗全 PASS，codex 9/10，2026-11-23） | [m1/m1.8-library-home.md](m1/m1.8-library-home.md) | 已删（squash 8e41823） |
| m1.9 | 成品分页视图（单页翻页+真实分页） | 基础 | 🔄 方向定案，预览第十三轮待过目（完整要点 srcStart/双向锚点；ADR #131；业务代码未开始） | [m1/m1.9-paged-view.md](m1/m1.9-paged-view.md) | 待切 |
| m2.1 | lease 端点（miniflare） | 共享 | ⬜ | [m2/m2.1-lease-endpoint.md](m2/m2.1-lease-endpoint.md) | 待切 |
| m2.2 | 双证状态机（幂等恢复边） | 共享 | ⬜ | [m2/m2.2-license-statemachine.md](m2/m2.2-license-statemachine.md) | 待切 |
| m2.3 | 激活向导+设置+角色门控 | 共享 | ⬜ | [m2/m2.3-activation-ui.md](m2/m2.3-activation-ui.md) | 待切 |
| m2.4 | keygen 全命令+灾备 | 共享 | ⬜ | [m2/m2.4-keygen-full.md](m2/m2.4-keygen-full.md) | 待切 |
| m3.1 | llm-client+sse+AiGateway(direct) | 基础 | ⬜ | [m3/m3.1-llm-client.md](m3/m3.1-llm-client.md) | 待切 |
| m3.2 | 模型连接页+consent | 基础 | ⬜ | [m3/m3.2-provider-settings.md](m3/m3.2-provider-settings.md) | 待切 |
| m3.3 | prompt-renderer+兜底包 | 基础 | ⬜ | [m3/m3.3-prompt-renderer.md](m3/m3.3-prompt-renderer.md) | 待切 |
| m3.4 | 块级修订闭环 | 基础 | ⬜ | [m3/m3.4-block-revise.md](m3/m3.4-block-revise.md) | 待切 |
| m3.5 | 导入 LLM 接入+mock Provider | 基础 | ⬜ | [m3/m3.5-import-llm-mock.md](m3/m3.5-import-llm-mock.md) | 待切 |
| m4.1 | evaluator+面板 | 基础 | ⬜ | [m4/m4.1-evaluator.md](m4/m4.1-evaluator.md) | 待切 |
| m4.2 | 红笔批注系统 | 基础 | ⬜ | [m4/m4.2-redpen.md](m4/m4.2-redpen.md) | 待切 |
| m4.3 | AI 走查 | 基础 | ⬜ | [m4/m4.3-walkthrough.md](m4/m4.3-walkthrough.md) | 待切 |
| m4.4 | 评测台+20 份校准 | dev | ⬜ | [m4/m4.4-bench-dev.md](m4/m4.4-bench-dev.md) | 待切 |
| m5.1 | 导出双轨+归档+文件关联 | 基础 | 🔄 部分（#125：PDF 直出+归档已落地；Word/批注版/长图/HTML 待做） | [m5/m5.1-export.md](m5/m5.1-export.md) | 待切 |
| m5.2 | 资源中心+模板工作室+诊断中心+dev 命令 | dev | ⬜ | [m5/m5.2-dev-toolbox.md](m5/m5.2-dev-toolbox.md) | 待切 |
| m5.3 | Prompt Studio 全功能 | dev | ⬜ | [m5/m5.3-prompt-studio.md](m5/m5.3-prompt-studio.md) | 待切 |
| m5.4 | NSIS/更新器/流水线/灾备演练/验收 | 共享 | ⬜ | [m5/m5.4-release.md](m5/m5.4-release.md) | 待切 |

**并行对**：m2.1–m2.2 ∥ m3.1–m3.3；m2.3–m2.4 ∥ m3.4；m4.4、m5.2–m5.3（dev 面）可与基础面收尾并行。
**M1 顺序注记（#129/#131）**：`m1.6 → m1.8 简历库 → m1.7 导入 → m1.9 成品分页视图`——库首页是首用闭环最后一环，导入需要库作为落点；m1.7 业务实现完成、待 codex 复核（#130，2026-11-30）；**m1.7 通过前不推进 m1.9**（m1.9 方向定案、预览待过目，#131，2026-11-24）。
**命名**：共享/基础面 `feat/<模块>`；dev 面 `feat/dev-*`。
> 注：所有 feat/fix 分支已删；状态列 hash 为模块收口点，当前 dev 指针见 STATE。
