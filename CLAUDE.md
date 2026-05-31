# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 先读 AGENTS.md

`AGENTS.md` 是安全规则、提示词治理、分支流程、Release Notes 流程、架构约束和产品优先级的权威来源。本文件只是导览层，遇到冲突一律以 AGENTS.md 为准。

非琐碎工作开始前，特别要重新过一遍这几节：

- **Data Protection**：任何破坏性 DB 操作前，必须有可验证的备份。
- **AI-First System Rules**：意图识别、路由、分类等核心判断必须走 AI 结构化输出，禁止用关键词匹配 / 正则 / 手写分支表当 fallback。
- **Prompt Governance**：新增产品级 prompt 只能从 `server/src/prompting/` 进入。
- **Development Branch Workflow**：`main` 是发布分支，`beta` 是预发布集成分支，常规路径是 feature 分支 → `beta` → `main`。
- **README Release Notes Workflow**：任何对用户可见的变化，提交 / 推送 / PR 之前先更新 `docs/releases/release-notes.md`（完整历史）并刷新 `README.md` `## 最新更新`（只保留最新）；纯内部改动要显式说明跳过。
- **Architecture Rules**：单文件软上限约 600 行，硬上限 700 行；高密度目录不要继续平铺，要建有责任边界的下级模块。

## 常用命令

下面命令默认在仓库根目录运行。环境要求：Node `^20.19 || ^22.12 || >=24`，pnpm `>=10.6`（推荐使用锁定的 `pnpm@10.6.0`）。

```bash
pnpm install                  # 仅准备 web/server 依赖；首次 dev:desktop 时再补拉 Electron runtime
pnpm dev                      # 并发启动 shared + server(3000) + client(5173)，带日志
pnpm dev:desktop              # 等到 3000 / 5173 起来后再启动 Electron 壳
pnpm build                    # shared → server → client
pnpm typecheck                # shared build + server/client/desktop 的 tsc --noEmit
pnpm lint                     # 本仓库的 lint 实际就是 tsc --noEmit
```

测试：

```bash
pnpm test                                         # 后端快速测试（基于编译产物，run-tests.cjs fast 分组）
pnpm --filter @ai-novel/server test:integration   # 真实 Prisma / 迁移 / RAG 兼容性等重型用例
pnpm test:all                                     # 后端快速 + 集成 + 客户端
pnpm test:client                                  # 客户端 node:test，TS 源码经 --experimental-strip-types 直跑
```

跑单个后端测试文件（先 `pnpm --filter @ai-novel/server build` 确保 dist 是最新的）：

```bash
cd server && node --test tests/<文件名>.test.js
# 也可以用已分组好的入口：
pnpm --filter @ai-novel/server test:routes
pnpm --filter @ai-novel/server test:book-analysis
pnpm --filter @ai-novel/server test:planner
pnpm --filter @ai-novel/server test:tools
pnpm --filter @ai-novel/server test:runtime
```

数据库（仅在改 Prisma schema 时才需要手动执行；首次 `pnpm dev` 会自动跑 `prisma generate` + `db push`）：

```bash
pnpm db:migrate    # prisma migrate dev（在 server 子包内）
pnpm db:seed
pnpm db:studio
pnpm db:restore    # 任何会清数据的路径前，先回看 AGENTS.md Data Protection
```

桌面打包（默认走 GitHub 侧 workflow，按 AGENTS.md，本地打包只在用户明确要求时执行）：

```bash
pnpm prepare:desktop-runtime          # 一次性下载 Electron runtime
pnpm stage:desktop                    # 构建 + staging；后续可用 *:reuse-stage 变体复用
pnpm dist:desktop:nsis                # Windows 安装包
pnpm verify:desktop-package           # dir-target 构建 + verifier
pnpm release:desktop:github           # 触发 GitHub Actions 发布工作流
```

按 AGENTS.md 的发布约束：公共 GitHub Release tag 必须等于 `v` + `desktop/package.json#version`，不能带 `desktop-` 前缀，也不能带 `-rN` 后缀。tag 与 version 不一致就先停下来对齐，再触发发布。

## 仓库结构（pnpm workspace）

```
client/    React 19 + Vite 7 + TanStack Query + Plate 编辑器 + Zustand
server/    Express 5 + Prisma 7 + LangChain/LangGraph + better-sqlite3 + Zod
shared/    跨包共享类型与协议（@ai-novel/shared）
desktop/   Electron 宿主 + electron-builder
docs/      wiki / plans / checkpoints / design / releases / architecture（详见 docs/README.md）
scripts/   根级别的运行 / 日志 / 端口等待辅助脚本
infra/     Docker 资源（Dockerfile.api / Dockerfile.web 在仓库根）
```

默认端口：client `5173`，server `3000`，API `http://localhost:3000/api`。客户端会用 `window.location.hostname:3000/api` 自动推导 API 来源，所以一般**不需要**单独建 `client/.env`，只在你想固定指向别的后端时才设置 `VITE_API_BASE_URL`。后端环境变量统一从 `server/.env` 读（参考 `server/.env.example`）。

## 后端架构（这部分不靠 `ls` 能看出来）

后端正处于向 `docs/wiki/architecture/module-boundaries.md` 描述的目标布局收敛的过程中。在 `services/novel/**`、`services/novel/director/**`、`routes/`、`modules/` 下新增文件前，先读那篇 wiki。

必须遵守的硬约束：

- **正文生产链路只有一条**。无论是自动导演、批量 pipeline、手动单章生成、手动修复，还是 Creative Hub 触发的执行，都必须汇入 `novelProductionOrchestrator` + stage runner + `ChapterRuntimeCoordinator`。`routes` / `director` / `creative hub` / 旧 service 只能作为控制入口，不允许自己持有 writer / patch repair / heavy repair / 正文保存 / 资产同步 / 复审推进逻辑。
- **Timeline finalization 不可绕过**。正文最终化之后，只有 `ChapterTimelineFinalizationService` 可以写入 `ChapterTimeAnchor` / `StoryTimelineEvent` / `TimelineHook` / `ChapterArtifactSyncCheckpoint`。修复成功 → 修复 runtime 调用 finalization；最大修复次数耗尽但允许继续 → 由批量 / 自动导演路径提交 degraded finalization；`replan_required` 仍保持阻塞。timeline 表的事实源是 `server/src/modules/timeline/`，writer / route / repair helper / 前端投影都不要直接拼装这些写入规则。
- **Director 模块继续收敛**。`server/src/services/novel/director/` 新增能力进入 `commands/` / `runtime/` / `state/` / `automation/` / `projections/` / `recovery/` / `phases/` / `http/`，**不要**继续在根目录堆 `novelDirector*.ts` 同级文件。
- **路由收敛进模块 `http/`**。`server/src/routes/` 只保留尚未迁移的旧入口。小说主链、自动导演、小说导出、世界设定的 HTTP 映射都在各自模块的 `http/` 下，由 `app.ts` 直接挂载。
- **应用能力层是新业务入口**。通过 `server/src/services/novel/application/` 的 capability 层组合，不要让路由和后台服务再回头依赖完整的 `NovelService` God Object。
- **`novelEventBus` 只承载轻量通知**。角色动力学同步、流水线快照、RAG 重索引、状态重算这类重副作��必须进入持久队列或专用 worker，事件 handler 不要内联执行。
- **读路径保持只读**。任务快照、事实检查、恢复建议生成不能在轮询 / 预览 / 投影读取时顺手写入 `run_resumed` 或恢复事件。状态写入必须由显式的执行 / 恢复流程负责。
- **稳定快照规则**。任何回填、同步、抽取、索引刷新都只消费章节稳定快照；只要章节还可能继续修复 / 重写 / 回退，就不要把这类动作挂在热路径里。

## Prompt 治理（server/src/prompting）

按 AGENTS.md 和 `server/src/prompting/README.md`：

- 新增产品级 prompt 必须是 `server/src/prompting/prompts/<family>/` 下的 `PromptAsset`，并在 `registry.ts` 注册，提供 `id` / `version` / `taskType` / `mode` / `language` / `contextPolicy`，结构化输出给 `outputSchema`，纯文本给 `postValidate`。`id` 用 `family.capability@vN` 风格。
- 调用走统一 runner：`runStructuredPrompt` / `runTextPrompt` / `streamTextPrompt` / `streamStructuredPrompt`。不要在 service 里直接拼 `systemPrompt` 然后 `invokeStructuredLlm`，也不要在产品级链路上裸调用 `getLLM()`。
- 已批准的例外只有：`llm/structuredInvoke.ts` 的 JSON repair、`llm/connectivity.ts` 的连通性探针、以及 `graphs/*` / `routes/chat.ts` / `services/novel/runtime/*` 等显式留在 registry 之外的流式桥接代码。改到旧的未纳管 prompt 路径时，默认整体迁入 registry，而不是继续在原文件扩写。

## 测试约定

- 后端测试在 `server/tests/`，用 `node:test` + `node:assert/strict`。快速分组（`server/scripts/run-tests.cjs fast`）会排除真实 SQLite 链路、迁移烟测、RAG 兼容导入、提示词治理扫描等重型文件——这些走 `test:integration` 或 `test:all`。
- 后端测试跑的是编译产物：写 `*.test.js`，先 `pnpm run build`，再 `require("../dist/...")`，与现有风格保持一致；不要新引入测试框架。
- 客户端测试直接跑 TS 源码（Node `--experimental-strip-types`），不需要单独构建客户端。

## 文档归位

`docs/README.md` 是权威分目。简化版地图：

- 稳定规则 / 模块边界 / 运行契约 → `docs/wiki/`
- 仍在执行的方案 → `docs/plans/`
- 阶段状态 / 迁移里程碑 → `docs/checkpoints/`
- 系统设计 → `docs/design/`
- 用户可见变化 → `docs/releases/release-notes.md`（完整历史）+ `README.md` `## 最新更新`（只留最新一次）

Wiki 条目要解释*为什么*（Background / Decision / Current Rule / Examples / Failure Modes / Related Modules / Source Documents），不是 changelog。Wiki 和 Release Notes 默认中文，跟周围文档保持一致。

## 改动注意事项

- 这是面向**写作新手**的 AI Native 产品。在产品 / UX / Agent 行为决策上，优先选能提高“整本书写完率”的路径，而不是给资深作者更多自由度。
- 用户可见的 UI 文案要写用户能做什么、系统在帮什么、下一步是什么；不要写成迁移说明或重构旁白。`现在 / 不再 / 已经 / 之前 / 原本 / 迁回 / 升级为` 这类“我们改了什么”的措辞不要出现在面向用户的文案里。
- 发布标识默认走日期制（例如 `### 2026-04-07`），除非用户明确要求转向 semver，否则不要在 README / Release Notes / 其他用户可见更新里引入 `v0.x.y` 之类的版本号。
