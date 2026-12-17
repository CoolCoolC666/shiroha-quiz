# mzy-quiz-mcp · 马原题库 MCP 服务

《马克思主义基本原理（2023版）》题库（1383 题 / 680 个在用概念）的 MCP 服务端，**零依赖**（只有 Node.js 标准库），通过 stdio JSON-RPC 2.0 提供 11 个工具：查题库、概念检索、出题、判分、概念薄弱分析、建库与导入。

## 运行

```bash
node apps/mcp/server.js
```

默认读取 `apps/web/data/mzy-full.json`。可用环境变量覆盖：

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `MZY_BANK_PATH` | `../web/data/mzy-full.json` | 题库 JSON（`{meta, questions[]}`，与刷题 App 的题库格式一致） |
| `MZY_MCP_STATE_DIR` | `./.state` | 作答记录 `attempts.json` 与导入的题库注册表 `registry.json` |
| `MZY_MCP_BANKS_DIR` | `./banks` | `build_bank` / `import_bank` 生成的题库文件 |

### 接入 MCP 客户端

MCode / Cursor / Claude Desktop 等支持 stdio MCP 的客户端添加：

```json
{
  "mcpServers": {
    "mzy-quiz": {
      "command": "node",
      "args": ["E:/000~/shiroha-quiz/apps/mcp/server.js"],
      "env": { "MZY_BANK_PATH": "E:/000~/shiroha-quiz/apps/web/data/mzy-full.json" }
    }
  }
}
```

（把路径换成你机器上的实际路径；`E:/000~/shiroha-quiz` 是本机克隆位置。）

## 工具

| 工具 | 用途 |
|---|---|
| `bank_overview` | 题库总览：题量、三模块（哲学 753 / 政治经济学 467 / 科学社会主义 111 / 导论 52）、章节/题型分布、概念数 |
| `list_concepts` | 概念清单：按 module / chapter / keyword 过滤，带题量与概念依据（教材原句） |
| `search_questions` | 按关键词、module、chapter、concept、type、knowledgeKey 搜题；默认**不含答案**，`includeAnswer:true` 才带答案解析与教材依据 |
| `get_question` | 按 id（如 `MZY-single-0001`）或题号取一道题：题干、选项、答案、解析、教材原文、概念标签与概念依据 |
| `pick_questions` | 出题：`mode` = `random`（随机）/ `weak`（按薄弱概念加权）/ `new`（优先未做）/ `wrong`（只出错题），支持 `seed` 复现组卷 |
| `check_answer` | 判分并返回解析、教材原文与概念依据（多选按字母集合比较，顺序无关） |
| `record_attempt` | 记录作答（`answers` 自动判分或直接 `correct`），写入 `.state/attempts.json` |
| `analyze_weakness` | 概念级薄弱分析（也可按 chapter / module / question），支持直接传入 `attempts` 数组而不落盘 |
| `build_bank` | 建库/组卷：按题目 id、自定义题目或 module/chapter/concept/type 筛选生成 shiroha 兼容题库 JSON |
| `import_bank` | 导入外部题库（对象或文件路径）：规范化题型/选项/答案后保存到 `banks/` 并注册到当前会话 |
| `list_banks` | 列出当前可用题库（内置 + 生成/导入） |

### 薄弱分析口径

- 概念是**题目上的 `knowledgePoints`**（每题 1–4 个，来自本项目概念挂接），一题多概念时每个概念各计一次作答。
- 每题只判对/错；`weaknessScore = wrong * 2 + (1 - accuracy)`，同分按错题数降序、正确率升序。
- 输入可直接用最小字段：`{ questionId, answers } ` 或 `{ questionId, correct }`（与网页学习记录 `details` 的字段兼容）。
- 网页端「学习分析 → 薄弱分析 → 概念」用同一套 `knowledgePoints` 聚合；网页的作答状态保存在浏览器 localStorage，MCP 的作答记录单独保存在 `.state/attempts.json`（二者互不自动同步；外部 Agent 可把网页记录导出后作为 `attempts` 传入）。

## 自检

```bash
node apps/mcp/smoke-test.cjs
```

覆盖 initialize / tools/list / 11 个工具（57 条断言，使用系统临时目录做状态隔离，不污染 `.state`）。

## 已知边界

- 关键词搜索是中文子串匹配（题干/选项/概念/章节/来源），不做语义向量检索。
- 一个 MCP 服务进程一个会话目录；多客户端同时写 `.state/attempts.json` 没有加锁，按单会话使用。
- `build_bank` 生成的 JSON 与 `data/mzy-full.json` 同构，可在刷题 App 的「导入题库」里直接导入；`import_bank` 注册的题库在 MCP 会话内立即可搜可出题，写入 `.state/registry.json` 后重启仍可用。
