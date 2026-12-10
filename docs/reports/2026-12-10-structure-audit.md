# Glass Start 文件结构审计

日期：2026-12-10。基线：`main` / `fb74902`（v5.6.8）。审计对象为受版本控制的全部 393 个文件（仓库 pack 9.62 MiB）。

本轮只回答一个问题：**现有文件与目录的组织方式是否还能低成本地继续演进**。不评价具体算法、样式细节或界面效果，也不重复架构文档已有的描述。

方法与证据来源：

- 只读清点：文件数、行数、体积、目录归属、命名模式。
- 自建脚本：静态导入图（分层合规、环检测、孤儿文件、重名 basename）、Markdown 相对链接、图标/壁纸/Emoji 引用与物理文件比对、类型检查覆盖矩阵、测试与源码的引用关系。
- 实跑验证：`npm run lint`、`npm run typecheck`、`npm run test:unit`、`npm run build`（详见末节）。

## 一、结论摘要

**结构健康度：A−。** 分层、命名、测试分域和文档索引的严格程度明显高于同规模个人项目；主要负债不在代码组织，而在**历史文档的维护成本**与**静态资产的体积/规格**。

| 维度 | 评级 | 主要依据 |
| :--- | :--- | :--- |
| 目录分层 | A | 6 层职责明确，边界由 `infra-module-boundaries` 机器强制 |
| 依赖方向 | A | 60 个模块静态扫描 0 违规、0 环；仅 2 处文档化的例外 |
| 命名一致性 | A | `.cjs`/`.mjs`、测试前缀、报告日期命名全部对齐 |
| 测试组织 | B+ | 域划分清晰，另有 1 个近千行的单测巨块 |
| 文档结构 | B | 现行文档链接 0 失效；23 篇历史报告无索引、39 处链接指向已迁移路径 |
| 资产组织 | B− | 无死图标/死 Emoji，但 `docs/assets` 与图标分辨率存在明显冗余 |
| 工程配置 | A− | 4 份 tsconfig 覆盖完整，CI 链路清晰；根目录条目偏多 |

四条主要判断：

1. **代码侧没有发现结构性问题**：无孤儿模块、无重名 basename、无循环依赖、无越层导入、无第三方运行时依赖。
2. **文档侧存在单向腐化**：10 月底把 `modules/*.js` 收拢为业务子目录后，历史报告里的 8 个旧路径共 39 处没有被同步，且目前**没有任何检查守护文档链接**。
3. **产物体积由静态资产主导**：`dist/` 4.86 MB 中壁纸占 73%、图标占 18%，而 JS+CSS+HTML 合计仅 9.6%。仓库侧 `docs/assets` 4.5 MB 也接近 pack 的一半。
4. **结构热点集中在 4 个超 400 行的文件**，其中 `page.css`（832 行）同时承载 5 类以上职责，是唯一与"按职责归位"原则存在张力的文件。

## 二、量化画像

### 源码与工具

| 区域 | 文件数 | 行数 | 说明 |
| :--- | ---: | ---: | :--- |
| `src/js/` | 60 个 `.js` | 8,728 | 平均 145 行/文件；另有 5 份 JSON 配置与 `types.d.ts`；最大 474 行 |
| `src/styles/` | 6 | 2,075 | 单入口 `main.css` 装配，无孤立样式文件 |
| `src/index.html` | 1 | 668 | 纯构建模板，无内联副本 |
| `sw.js` | 1 | 489 | 仓库内唯一位于 `src/` 之外的源文件 |
| `scripts/` | 24 | 3,950 | 约为业务源码的 45% |
| `test/` | 44 | 13,132 | 测试/源码 ≈ 1.5 : 1 |

### 静态资产

| 区域 | 体积 | 明细 |
| :--- | ---: | :--- |
| `public/icons/` | 808 KB | 127 张域名 PNG（115 张为 128×128，单张最大 40 KB）+ 38 个 Emoji SVG + 4 个应用图标 |
| `public/wallpapers/` | 3.5 MB | 8 张 AVIF + 8 张缩略图 |
| `docs/assets/` | 4.5 MB | 4 张 1440×900 PNG（中英各一套，单张 0.9–1.45 MB） |
| `docs/performance/` | 120 KB | 3 份原始基准 JSON |
| 构建产物 `dist/` | 4.86 MB | 壁纸 3.54 MB、图标约 720 KB、HTML 199 KB、JS 169 KB、CSS 98 KB |

> 体积以文件字节数计。目录级 `du` 因 4 KiB 块取整会把 127 个小图标放大到约 1.3 MB，评估单文件或总量时应以字节为准。

资产引用完整性（与 `bookmarks.json`、`catalog-*.json`、`weather-icons.js`、`constants.js`、`public/manifest.json` 比对）：

- 127 张域名图标**全部**被引用，无孤儿（其中 115 张为 128×128，明显超过 24/32 px 的渲染基准）；
- 38 个 Emoji SVG 全部被天气映射或开源致谢条目使用，无孤儿；
- 8 张壁纸与 8 张缩略图与 `backgrounds.js` 一一对应，缩略图由命名约定派生；
- 未发现"配置里引用但文件缺失"的条目（4 个含语言子域的 URL 通过显式 `icon` 字段指向同一文件，属正常）。

## 三、分层与依赖（实测）

依赖方向为 `config → state → utils → core → modules → app`，由 `test/infra-module-boundaries.test.mjs` 通过 esbuild metafile + AST 双重校验强制，且**显式包含当前未被引用的文件**，因此新增孤立文件也不能绕过规则。

本轮独立复核（不依赖该测试，直接解析 60 个模块的静态导入）：

| 检查项 | 结果 |
| :--- | :--- |
| 越层导入（modules→app、core→modules 等） | 0 |
| 循环依赖 | 0 |
| 未被任何文件引用的源码模块 | 0 |
| 同名 basename（易混淆） | 0 |
| 非相对路径 / 第三方运行时导入 | 0 |

两处例外均为文档化设计，不属于缺陷：

- `utils/bookmark-model.js`、`utils/category-catalog.js`、`utils/weather-view.js` → `core/i18n.js`（架构文档的依赖表已允许"需要翻译时可使用 i18n"）。
- `config/constants.js` → 根目录 `bookmarks.json`（"根目录书签 JSON 只从 constants.js 载入"）。

`sw.js` 位于根目录却 import `src/js/utils/offline-cache.js`，是唯一的"根源码依赖 src"结构；架构文档第 324 行已说明该模块承担页面与 Worker 共用的作用域/池名，属有意设计，此处仅作记录。

## 四、结构热点

| 文件 | 行数 | 承载职责 | 判断 |
| :--- | ---: | :--- | :--- |
| `src/styles/page.css` | 832 | 主题令牌、字体、焦点反馈、双屏、起始页、分类导航、天气浮层、安全区、触控规则 | **唯一与"按职责归位"有张力的文件**：JS 侧按业务分目录，CSS 侧却按"表面"分文件，天气浮层样式因此落在 `page.css` 而非 weather 业务 |
| `src/js/modules/search/search-suggestions.js` | 474 | 候选生成、下拉面板渲染、键盘导航、网络请求调度 | 四个职责同处一文件，接近拆分阈值 |
| `src/js/modules/weather/weather.js` | 418 | 弹窗开关、DOM 渲染、请求编排、点击事件 | 与 `weather-service.js` 的边界在同文件内反复交织 |
| `sw.js` | 489 | 缓存版本、校验、配额重试、恢复页、路由、消息 | 单文件 Worker，可维护但有 5 个以上关注点；拆分会牵动构建与 4 个 sw 测试，收益/成本比一般 |
| `src/styles/settings.css` | 594 | 设置控件、壁纸网格、语言、快捷键、书签编辑/挑选、确认框 | 与 `page.css` 同类问题，程度较轻 |

参考阈值（仅作评估依据，不要求立即执行）：**单个文件超过 450 行且同时承担 3 类以上职责时**评估拆分；拆分必须保持 `main.css` 导入顺序与架构文档「样式索引」同步，否则会引入新的不一致。

`src/js/config/` 存在 4 个 3–9 行的微模块（`engine-head.js`、`language.js`、`locales/index.js`、`engine-icons.js`），文件数占比高，但各自承担首屏注入或单一真理源职责，**不建议合并**。

## 五、发现清单

### F1（P2）历史报告 39 处链接指向已迁移路径，且无检查守护

8 个旧路径在 5 篇报告中出现 39 次：

| 失效目标（旧路径） | 出现次数 | 现行路径 |
| :--- | ---: | :--- |
| `src/js/modules/wallpaper.js` | 8 | `modules/wallpaper/wallpaper.js` |
| `src/js/modules/search.js` | 7 | `modules/search/search.js` |
| `src/js/modules/bookmarks.js` | 6 | `modules/bookmarks/bookmarks.js` |
| `src/js/modules/settings.js` | 6 | `modules/settings/settings.js` |
| `src/js/modules/search-events.js` | 6 | `modules/search/search-events.js` |
| `src/js/modules/weather.js` | 4 | `modules/weather/weather.js` |
| `src/js/modules/settings-events.js`、`bookmark-editor.js` | 各 1 | 对应业务子目录 |

现行文档（`README*.md`、`AGENTS.md`、`CONTRIBUTING*.md`、`docs/*.md`）**链接完好，0 失效**——腐化只发生在历史报告，说明此前的目录迁移执行得很干净，缺的只是收尾核对与一条自动检查。

### F2（P2）23 篇历史报告没有索引，读者无法区分"现行结论"与"过期快照"

- `docs/reports/` 现有 23 篇、5,743 行，其中 4 篇长报告（`11-10` code audit 937 行、`11-11` code audit 1,054 行、`11-11` security audit 1,045 行、`11-17` test audit 823 行）合计 3,859 行，占该目录 67%。
- 两篇全量 code audit 相隔仅一天，结构（执行摘要 → 范围 → 缺陷编目 → 测试评估 → 路线图）几乎同构，结论重叠；`ARCHITECTURE.md` 只链接了 5 篇。
- 后果：同一问题可能同时存在"已修复"与"仍存在"两种记载，新人或后续代理容易按旧结论行动。这比链接失效更贵。

### F3（P2）静态资产体积与重复

- `docs/assets` 4 张 1440×900 PNG 合计 4.5 MB，接近仓库 pack（9.62 MiB）的一半；中英两套仅界面语言不同。
- 构建产物 `dist/` 4.86 MB 中，壁纸 3.54 MB（73%）、图标 870 KB（18%），应用代码（JS+CSS+HTML）466 KB（9.6%）。
- 这不影响首屏（壁纸按需、图标懒加载），但影响 Pages 发布体积与首次冷启动缓存填充。

### F4（P3）图标分辨率远超实际渲染尺寸

`CONFIG.UI.ICON_SIZE_SM = 24`、`ICON_SIZE_MD = 32`，而 127 张图标中 115 张为 128×128（最大单张 40 KB，合计 808 KB）。在 3× 屏上 96×96 已足够覆盖 32 px 渲染，128 属于无收益的超采样。

### F5（P3）单文件职责集中

见上节热点表。优先关注 `page.css` 的天气浮层样式——它与 `modules/weather/` 的目录归属不一致，是最容易被后来者改错的点。

### F6（P3）测试选择清单与命名重复表达

`test/support/test-selection.mjs` 手工白名单 6 项，其中 4 项已带 `-unit` 后缀，2 项没有（`data-pure-models.test.mjs`、`infra-icon-sync.test.mjs`）。新增纯单元测试若忘记登记，会触发整包构建而无人察觉。建议：**按 `-unit` 后缀自动判定，另设显式例外集**，让命名成为唯一真理源。

### F7（P4）测试巨块

`test/data-settings-save.test.mjs` 942 行、单个 `test()` 下挂 6 个 subtest；同域其余文件 5–16 个顶层 `test()`。它承担"设置保存 + 冲突控制 + 缓存清理 + 重置"四类行为，是测试侧唯一的结构热点。短期内由 `t.test` 隔离，失败定位仍可用；若继续增长，按上述四类拆成同域文件即可。

### F8（P4）根目录工程文件偏多

根目录 21 个条目，含 4 份 `tsconfig*.json`、双语 README/CONTRIBUTING、`bookmarks.json`、`sw.js`、`start.command`、`wrangler.jsonc`。收拢到 `config/` 会牵动 `tsc`、测试运行器、CI 与文档多处路径，收益有限，**建议暂缓**。

### F9（P4）测试适配层位于生产源码树（已受控）

`src/js/testing/bridge.js` 位于 `src/js/` 内，靠构建裁剪。已验证：生产构建的 esbuild metafile 不含该模块、不含任何 `node_modules/` 路径。风险由 `infra-module-boundaries` 守护，可接受。

## 六、建议的最小改动

按"收益/成本"排序，前两项建议优先：

| # | 改动 | 覆盖问题 | 成本 |
| :--- | :--- | :--- | :--- |
| 1 | 在 `scripts/lint.mjs` 增加文档相对链接检查（扫描 `README*.md`、`AGENTS.md`、`CONTRIBUTING*.md`、`docs/*.md`、`docs/reports/*.md`），失效即失败 | F1 的复发 | 约 40 行，无新依赖 |
| 2 | 新增 `docs/reports/README.md` 索引：按主题归组，标注每篇基线版本与"结论是否仍适用"；对重叠的两篇 code audit 标注后者取代前者 | F2 | 一次性整理，30 分钟 |
| 3 | 只修正历史报告中的 8 个旧路径（不改内容、不改结论），或按 #1 的检查范围把历史报告设为"冻结区"并在报告头加一行路径说明 | F1 存量 | 机械替换 39 处 |
| 4 | `docs/assets` 转 AVIF/WebP 并适度降分辨率（1440 宽足够），同时保留 PNG 源文件时不入库 | F3 | 单次转换，预计 -3.5 MB |
| 5 | `scripts/sync-icons.mjs` 规范化尺寸改为 96×96，`lint/bookmarks.mjs` 增加尺寸上限提示 | F4 | 小改 + 重跑同步，预计 -400 KB（复核后未采纳，见第八节 F4） |
| 6 | `test-selection.mjs` 改为按 `-unit` 后缀判定 + 例外集 | F6 | 约 10 行 |

不建议现在动手的：拆 `sw.js`、拆 `page.css`、收拢 `tsconfig`、合并 config 微模块——都属于"文件变大"或"工具惯例"驱动的重构，与项目自身"文件变大本身不是拆分理由"的约束冲突。**只有 `page.css` 的天气浮层值得在下一次天气相关改动时顺带迁出**，因为那是职责归属错误，不是单纯的行数问题。

## 七、验证记录

在 Node v22.22.3 下执行（`package.json` 要求 `^24.15.0 || >=26.0.0`，`npm ci` 报 `EBADENGINE` 警告但全部通过；CI 使用 24.23.0）：

| 命令 | 结果 |
| :--- | :--- |
| `npm ci` | 成功，62 个包，仅有引擎版本警告 |
| `npm run lint` | 52 项检查全部通过 |
| `npm run typecheck` | 4 份 tsconfig 全部通过 |
| `npm run test:unit` | 51 个测试通过 |
| `npm run build` | 成功，产物 4,857.80 KB，58 个依赖模块，CSS 97.73 KB 内联 |

未执行：全量 `npm test`（需 Chrome 与浏览器下载）、`npm run test:w3c`（需 Nu 校验服务）。本轮结论不依赖这两项，因为它只涉及文件组织，不涉及渲染行为。

本节保留审计当时的状态。同日的处理结果见下节。

## 八、处理结果（同日）

审计后按上文清单完成处理，以下为落地方式与可复核的数值。

| 发现 | 处理 | 证据 |
| :--- | :--- | :--- |
| F1 历史报告失效链接 | 39 处链接按旧路径映射改为现行路径，报告正文与结论未改；20 处指向已不存在行号的 `#L` 锚点一并移除（源码拆分后行号失效）。新增 `scripts/lint/docs.mjs` 校验根目录、`docs/` 与 `.github/` 下 Markdown 的本地链接，含 HTML `<a href>` / `<img src>` | `npm run lint`：34 份文档 279 处链接全部可解析 |
| F2 报告无索引 | 新增 [docs/reports/README.md](./README.md)，按日期登记基线、状态与一句话结论；lint 同步校验每篇报告均已登记 | `npm run lint`：24 篇报告均已登记 |
| F3 文档截图与资产体积 | 4 张 PNG 转 WebP（质量 82），`capture-preview.mjs` 改为直接输出 WebP 并按 1x 截图，移除 macOS 专用 sips 步骤；`docs/assets` 4.54 MB → 252 KB | 首屏截图 1.45 MB → 61 KB；WebP q82 为有损压缩（PSNR 39.4 dB，常规查看无可见差异），输出尺寸仍为 1440×900 |
| F4 图标分辨率 | **复核后回滚，保持 128 px**。128→96 实测只省 186 KB（约占 dist 3.8 %），代价是 116 个二进制无法评审，且 33 张重新量化后反而变大（合计 +27 KB，最差 +69 %）；改用 `-filter Box` 可到 478 KB，但仍需重写全部图标，收益不足 310 KB 且无法在此环境做视觉确认。同步脚本、`icon-png.mjs` 校验与测试维持原状 | `public/icons` 127 张、808 KB，与 v5.6.8 一致 |
| F5 单文件职责集中 | 未拆分。`page.css` 与 `sw.js` 的体量由功能面决定，项目自身约定"文件变大本身不是拆分理由"；天气浮层样式迁出留给下一次天气改动，避免在无浏览器环境下调整层叠顺序 | — |
| F6 测试选择清单 | 改为按 `-unit` 后缀判定纯单元测试，仅保留两份历史文件名作为例外集 | `test:unit` 51 项通过 |

`test/ui-search.test.mjs` 原先借用 `docs/assets/preview-start.png` 作为大图上传夹具；截图转 WebP 后改为由 `test/support/png-fixture.mjs` 在运行期生成 1440×900 PNG，仓库不再保留该二进制。

改后复跑：`lint` 55 项通过、`typecheck` 4 份配置通过、`test:unit` 51 项通过、`build` 成功（图标未改动，`dist/icons` 127 张 808 KB）。
