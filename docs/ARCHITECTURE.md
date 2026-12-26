# Glass Start 架构说明

> “如无必要，勿增实体。”——保持极简透明，拒绝过度工程。

本文说明源码组织、模块边界、状态流、缓存策略和验证边界，**实现细节以源码为准**。使用、部署与命令参数见 [README.md](../README.md)，工程约束与分级验证见 [AGENTS.md](../AGENTS.md)。业务配置统一维护在 `src/js/config/`：通用阈值、存储键与计时配置见 `constants.js`，主题、壁纸、引擎及图标配置见各对应模块。

## 目录

- [目录速查](#目录速查)
- [模块索引](#模块索引)
- [模块边界与状态归属](#模块边界与状态归属)
- [模块与构建](#模块与构建)
- [书签与设置状态](#书签与设置状态)
- [壁纸与主题](#壁纸与主题)
- [切屏与页面生命周期](#切屏与页面生命周期)
- [浮层与无障碍](#浮层与无障碍)
- [离线缓存与更新](#离线缓存与更新)
- [搜索与天气](#搜索与天气)
- [安全与验证边界](#安全与验证边界)

## 目录速查

| 路径 | 用途与维护位置 |
| :--- | :--- |
| `src/` | 应用源码：`index.html` 为构建模板，`styles/` 为样式，`js/` 为逻辑，`svg/` 为 SVG 精灵，`extension/` 为 Chrome 扩展清单与图标 |
| `src/js/config/` | 业务配置与首屏共享配置；构建时注入 HTML，避免维护内联副本 |
| `public/` | 构建时原样复制的静态资源，包括 `icons/`、`wallpapers/`、许可文件、PWA 清单及托管响应头规则 |
| `bookmarks.json` | 默认快捷书签与分类目录的编辑入口，构建时打包进应用 |
| `sw.js` | Service Worker 源文件，构建时注入缓存版本后输出到 `dist/sw.js` |
| `scripts/` | 构建、开发服务、静态检查、图标同步等工程工具；CommonJS 使用 `.cjs`，ES 模块使用 `.mjs` |
| `test/` | 顶层保留回归用例、运行器及性能评测入口；`support/` 集中 CDP、测试服务器、共用辅助函数和测试选择规则；测试产物位于已忽略的 `test/artifacts/` |
| `docs/` | 持续维护的架构说明、切屏评测说明及可选 Safari 参考清单 |
| `docs/reports/` | 版本验收、性能基线或重大验证依据，统一命名为 `YYYY-MM-DD-topic.md`，并在下方历史验证段落登记链接；不为常规审计或开发过程新增报告 |
| `docs/performance/`、`docs/assets/` | 性能原始数据与文档图片 |
| `dist/`、`extension/` | 网页版与 Chrome 扩展的构建产物，由构建生成，不手工修改，不纳入 Git |
| `.github/` | CI、部署工作流及 Issue / PR 模板 |
| 根目录工程文件 | `package.json` 与锁文件管理依赖和命令；`tsconfig.json`、`tsconfig.sw.json`、`tsconfig.scripts.json` 与 `tsconfig.tests.json` 分别管理页面、Service Worker、工程/测试辅助脚本及顶层测试文件的类型检查；`wrangler.jsonc` 配置 Cloudflare 部署；`start.command` 为 macOS 启动入口 |

历史验证包括 [2026-10-24 审计修复](./reports/2026-10-24-audit.md)、[2026-10-28 目录与扩展核实](./reports/2026-10-28-structure-verification.md)、[2026-10-28 多语言验证](./reports/2026-10-28-english-localization.md)、[2026-10-29 模块修复](./reports/2026-10-29-module-review.md) 和 [2026-11-08 v5.5.0 验收](./reports/2026-11-08-regression-verification.md)。性能对照见 [2026-10-23 Safari](./reports/2026-10-23-safari-performance.md)、[2026-10-25 切屏基准](./reports/2026-10-25-transition-performance.md) 和 [2026-10-29 切屏与恢复](./reports/2026-10-29-transition-audit.md)。结果仅适用于各报告所列源码与环境。

## 模块索引

### 按问题定位

先按功能找到主入口，再沿实际导入关系阅读。静态 DOM 在 `src/index.html`，运行时节点由各功能模块渲染，缓存登记与类型分别在 `src/js/state/dom.js`、`src/js/types.d.ts`。表内 JS 路径相对 `src/js/`，CSS 相对 `src/styles/`，测试片段可用于 `npm test -- <片段>`。

| 功能 / 问题 | DOM 或检索词 | 逻辑入口 | 样式入口 | 直接相关测试片段 |
| :--- | :--- | :--- | :--- | :--- |
| 启动、全局按键与失焦 | `init()`、`keydown`、`tab-blurred` | `main.js` → `init.js` / `events.js` | `page.css` | `lifecycle.test`、`ui-screen-gestures` |
| 双屏、滚轮、触摸与恢复 | `startSection`、`navSection`、`navContent` | `core/screen-state.js`、`core/screen-input.js` | `page.css`、`animations.css` | `ui-screen-` |
| 快捷书签、分类导航与图标 | `bookmarks`、`navCategories`、`sidebarList` | `modules/bookmarks/bookmarks.js`、`modules/bookmarks/bookmarks-nav.js`；字段与 URL 在 `utils/bookmark-model.js`，图标在 `utils/favicon.js`，目录索引在 `utils/category-catalog.js` | `page.css`、`glass.css` | `data-i18n`、`ui-nav-rendering`、`infra-theme-favicon`、`infra-icon-sync` |
| 搜索、引擎及本地/网络联想 | `searchInput`、`engineBtn`、`suggestionMenu` | `modules/search/search.js`、`modules/search/search-suggestions.js`、`modules/search/search-suggest-net.js`、`modules/search/search-events.js`；`utils/bookmark-search.js`；`config/engines.js`、`config/engine-icons.js`、`config/engine-head.js` | `search.css` | `ui-search`、`data-pure-models`、`data-bookmarks-features` |
| 以图搜图、图片链接分流 | `imageSearchBtn`、`imageSearchInput`、`lensUploadFrame` | `modules/search/search.js`、`modules/search/image-search.js`、`modules/search/search-events.js`；上传配置在 `config/image-search-uploads.json`，搜图结果页在 `config/engines.js` | `search.css`、`page.css` | `ui-search` |
| 设置打开、完成、取消与重置 | `editModal`、`saveEditBtn`、`tabAppearance`、`tabData` | `modules/settings/settings.js`、`modules/settings/settings-session.js`、`modules/settings/settings-data.js`；控件事件在 `modules/settings/settings-events.js` | `settings.css`、`glass.css` | `data-settings-save`、`ui-modal-accessibility`、`ui-rendered-contracts`、`ui-responsive-layout` |
| 书签草稿、挑选与拖拽 | `draftBookmarks`、`editList`、`bookmarkPicker` | `state/bookmark-draft.js`、`modules/bookmarks/bookmark-editor.js`、`modules/bookmarks/bookmark-picker.js`、`modules/bookmarks/bookmark-drag.js` | `settings.css`、`glass.css` | `data-bookmark-picker`、`data-bookmarks-features`、`data-pure-models` |
| 壁纸预览、取消、保存与主题色 | `bgLayer`、`presetWallpaperGrid`、`urlBgInput` | 直链输入在 `modules/settings/settings-controls.js`；`modules/wallpaper/wallpaper.js`、`modules/wallpaper/wallpaper-store.js`；`core/wallpaper-renderer.js`、`core/theme-engine.js`；`utils/idb.js`；`config/backgrounds.js`、`config/themes.js` | `page.css`；壁纸网格在 `settings.css` | `data-wallpaper`、`infra-theme-favicon` |
| 天气、定位与缓存显示 | `weatherBtn`、`weatherPopover`、`weatherNum` | `modules/weather/weather.js`、`modules/weather/weather-service.js`；`utils/weather-model.js`、`utils/weather-data.js`、`utils/weather-view.js`、`utils/weather-head.js`；`config/weather-icons.js` | `page.css`、`glass.css` | `data-weather-features`、`data-weather-unit`、`data-pure-models` |
| 语言、目录翻译与旧链接兼容 | `data-i18n`、`languageModal`、`canonicalBookmarkUrl` | `modules/settings/settings-controls.js`、`core/i18n.js`；`utils/bookmark-model.js`、`utils/category-catalog.js`；`config/language.js`、`config/locales/` | `page.css`；语言选项在 `settings.css` | `data-i18n` |
| 模态层叠、焦点、确认框 | `OverlayStack`、`confirmModal`、`inert` | `core/overlay-stack.js`、`core/dialogs.js`；具体弹窗入口在 `modules/settings/settings.js`、`modules/settings/settings-static-modals.js` | `settings.css`、`glass.css`、`animations.css` | `ui-modal-accessibility`、`ui-overlay-modals` |
| 时钟、日期与圣诞/元旦装饰 | `clock`、`date`、`christmasSnow`、`christmasGreeting` | `modules/clock.js`、`modules/christmas.js`、`config/christmas.js` | `page.css`、`animations.css` | `lifecycle.test`、`infra-module-boundaries` |
| 快捷键速查与开源致谢 | `shortcutModal`、`creditsModal` | `modules/settings/settings-static-modals.js`（内容、开关）、`modules/settings/settings-events.js`（控件事件） | `settings.css`、`glass.css` | `ui-overlay-modals` |
| 指针倾斜、卡片高光与书签行位移 | `pointermove`、`--mouse-x`、`animateBookmarkLayout` | `core/gestures.js`、`core/motion.js`；`modules/bookmarks/bookmark-motion.js` | `glass.css`、`animations.css` | `ui-nav-rendering`、`ui-screen-gestures`、`ui-rendered-contracts` |
| 网页离线缓存、升级与清理 | `ACTIVATE_UPDATE`、`updateNotice`、`clearCacheBtn` | 根目录 `sw.js`；`core/service-worker-updates.js`；清理流程在 `modules/settings/settings-data.js`，按钮绑定在 `modules/settings/settings-events.js` | `page.css` | `infra-sw-`、`data-settings-save` |
| 网页构建、并发发布、首帧与扩展差异 | 构建插槽、`publishWebBuild`、`__GLASS_EXTENSION__` | 根目录 `scripts/build.cjs`、`scripts/publish-build.cjs`、`scripts/html-template.cjs`、`scripts/build-extension.cjs`、`src/extension/manifest.json` | `main.css` 为唯一编译入口 | `infra-build-pipeline`、`infra-security`、`infra-chrome-extension`、`infra-theme-favicon`、`infra-tooling` |

### 样式索引

| 文件 | 职责与边界 |
| :--- | :--- |
| `src/styles/main.css` | 唯一装配入口：导入顺序、Tailwind `@source`、`@theme` 与自定义变体；不继续堆放功能选择器。 |
| `src/styles/page.css` | 全局变量、字体、焦点/按压反馈、双屏、起始页与分类导航、天气浮层、安全区及通用触控规则。 |
| `src/styles/search.css` | 搜索框聚焦、搜索按钮、引擎菜单、联想列表及其选中/悬停状态。 |
| `src/styles/settings.css` | 设置面板控件、外观与数据页布局、壁纸网格、语言选项、快捷键、书签编辑/挑选器及确认框。 |
| `src/styles/glass.css` | 共用玻璃材质、玻璃按钮/徽章、书签卡片高光/倾斜及降低透明度降级。 |
| `src/styles/animations.css` | 关键帧、入场/退出与减弱动效规则。 |

CSS 通过 `main.css` 按 `@import` 顺序编译为内联样式。`scripts/lint.mjs` 扫描 `src/styles/` 下全部 CSS；新增样式文件须同时加入入口导入与本索引，修改前核对对应文件中的同名选择器。

### 数据与共享机制

- **目录与配置**：`bookmarks.json` 维护共享书签目录与中文默认快捷入口；语言入口差异、译文与英文默认快捷入口在 `config/locales/catalog-*.json`；运行时阈值、存储键及计时配置在 `config/constants.js`。
- **内存与 DOM 状态**：全局模型见 `state/store.js`，草稿操作见 `state/bookmark-draft.js`；DOM 缓存登记见 `state/dom.js` 与 `types.d.ts`。
- **共用工具**：HTML 安全输出与列表键盘导航在 `utils/helpers.js`；书签字段与 URL 规则在 `utils/bookmark-model.js`；图标处理在 `utils/favicon.js`；LocalStorage JSON 读写在 `utils/storage.js`，壁纸 IndexedDB 在 `utils/idb.js`；目录索引在 `utils/category-catalog.js`。
- **测试接口**：仅在 `testing/bridge.js`（生产构建裁除）；测试可访问共享状态对象、DOM 缓存及已有的业务和存储操作，部分内部状态通过只读访问器提供。不得为测试新增生产业务状态写入口。
- **工程辅助**：本地图标同步在 `scripts/sync-icons.mjs`（资源在 `public/icons/`）；测试共用 CDP 与服务辅助在 `test/support/`，回归用例保持 `test/` 顶层。

## 模块边界与状态归属

局部任务先读上方定位表中的拥有模块，再查直接调用方、配置和对应测试。目录归属取决于实际职责，文件变大本身不是拆分理由；不建立统一转发入口、通用业务框架或新的状态容器。移动函数时同步调整消费方的直接导入，不在旧模块保留兼容转发。

### 依赖方向

| 所在层 | 可导入范围 | 边界 |
| :--- | :--- | :--- |
| 顶层 `main.js / init.js / events.js` | 顶层及下方各运行时层 | 启动、唤醒、全局快捷键及跨业务协调；不承载控件内部的数据流程。 |
| `modules/` | 业务模块、core、utils、state、config | 按业务域子目录组织（`bookmarks/`、`settings/`、`search/`、`wallpaper/`、`weather/` 及单文件 `clock.js`、`christmas.js`）；控件事件放在对应的 `*-events.js`，不得反向导入顶层装配或测试模块。相关业务可直接调用，不强行引入消息总线。 |
| `core/` | core、utils、state、config | 页面共用机制；不导入业务模块，业务回调由顶层装配，例如切屏钩子。 |
| `utils/` | utils、config；需要翻译或语言环境时可使用 `core/i18n.js` | 不导入共享应用状态、DOM 缓存、业务或顶层装配；DOM 工具只操作显式传入的节点。 |
| `state/` | state、config | 保存共享数据及草稿操作；不渲染、不绑定事件、不发请求或落盘。 |
| `config/` | config | 提供业务配置；根目录书签 JSON 只从 `constants.js` 载入，不反向依赖 `core/`。 |
| `testing/bridge.js` | 以上各层 | 仅适配现有测试接口。唯一反向入口是 `main.js` 受标记控制的动态导入，生产构建必须裁除。 |

`infra-module-boundaries.test.mjs` 扫描全部 `src/js/**/*.js`，检查静态导入、转发导出与字面量动态导入的依赖方向及无环性，并验证生产包不含第三方运行时库或测试适配层（`npm test -- infra-module-boundaries`）。

### 状态与行为的拥有模块

| 数据 / 行为 | 修改入口与协作边界 |
| :--- | :--- |
| `state.engine` | `modules/search/search.js` 校验并更新偏好和引擎控件。用户选引擎后，由 `search-events.js` 关闭菜单并用当前查询请求联想。启动和设置重置只应用偏好。全局事件分发搜索按键与跨业务关闭。 |
| `state.currentSection`、切屏锁 | `core/screen-state.js`；输入识别在 `core/screen-input.js`，导航渲染钩子由 `init.js` 注册。 |
| 设置会话与提交阶段 | `modules/settings/settings-session.js` 的 `setEditPhase()` 更新 `modalState.phase`，由阶段派生 `state.editOpen` 和按钮状态；`settings-events.js` 负责控件绑定与局部交互。 |
| `modalState.draftBookmarks`、`bookmarksChanged` | 通过 `state/bookmark-draft.js` 增删改排；编辑器负责行渲染、清洗与收集，挑选器负责目录卡片，`modules/bookmarks/bookmark-drag.js` 负责拖拽，删除与重排共用 `modules/bookmarks/bookmark-motion.js` 的 FLIP。 |
| 壁纸草稿、`state.bg / customWallpaper`、图片任务及暗度预览队列 | `modules/wallpaper/wallpaper.js` 管理选择、预览和提交；设置模块决定何时保存或取消。图层与取色分别在 `core/wallpaper-renderer.js / theme-engine.js`。 |
| 语言、暗度、切屏动效草稿 | `modules/settings/settings.js` 协调草稿与顺序提交；实际暗度显示交给 wallpaper，切屏模式交给 screen-state，语言生效通过刷新完成。 |
| `pageData.categories / bookmarks` | 分类由 `init.js` 初始化，发布后只读。内容变化时替换目录数组，按数组和语言重建共享索引。快捷书签由 `modules/bookmarks/bookmarks.js` 派生、保存并渲染。 |
| 搜索候选、天气请求、图层和主题内部状态 | 留在对应模块内部；跨模块只调用导出操作，不为测试新增生产状态写入口。 |
| 持久化 | 业务模块决定内容与时机；`utils/storage.js / idb.js` 只执行存储操作，不回调业务或渲染。设置保存不是跨存储的原子事务。 |
| 浮层显示、隔离与焦点 | `core/overlay-stack.js` 维护关闭顺序及非模态面板的交互状态，原生模态负责背景隔离和 Tab 导航。顶层转交 Escape，业务提供关闭回调。 |

### 工程、样式与测试

- 构建入口 `scripts/build.cjs`、`publish-build.cjs` 与 `html-template.cjs` 分别负责编译、原子发布和模板注入；扩展构建复用网页编译。每轮构建读取一次应用版本与搜图上传配置，供品牌卡片、扩展清单、CSP 与应用脚本使用。
- 开发服务与文件监听在 `scripts/server.cjs` 与 `watch.cjs`；修改构建脚本或其辅助模块后须重启开发服务（HTTPS 与 `start.command` 用法见 [README.md](../README.md#本地开发工作流)）。
- 静态检查入口 `scripts/lint.mjs` 统一调度 `scripts/lint/{ast,dom,css,i18n,html,bookmarks,manifest}.mjs`，不进入浏览器。
- 样式按「样式索引」划分布局、材质和动效，同一控件可组合使用。
- 测试共用辅助只放在 `test/support/`，业务源码不得导入。

## 模块与构建

应用使用原生 ES 模块与 Web API，无 npm 运行时依赖；Tailwind CSS v4、esbuild、TypeScript、Acorn、PostCSS 和 Stylelint 仅参与开发、检查与构建。`.github/workflows/ci.yml` 在工作流指定的 Node 24 LTS 下默认运行 lint、typecheck、纯单元测试、基础契约测试（`infra-security`、`infra-module-boundaries`、`infra-build-pipeline`）、Chrome 冒烟测试（`lifecycle.test`、`infra-sw-upgrade`、`data-settings-save`、`infra-chrome-extension`）及本地 Nu/Stylelint 校验，测试快照与部署产物共用一次生产构建（手动启用 `run_full_tests` 时将冒烟测试替换为全量 Chrome 测试），main 推送通过后自动发布 GitHub Pages 并通过 `scripts/retain-deployed.cjs` 保留当前线上版本化脚本。

```mermaid
flowchart TD
    Source["src/index.html · src/styles · src/js"] --> Build["scripts/build.cjs"]
    Data["bookmarks.json"] --> Build
    Assets["public/ · sw.js"] --> Build
    Build --> Dist["dist/index.html · app-builds/ · image-builds/ · sw.js · 静态资源"]
    Source --> ExtensionBuild["scripts/build-extension.cjs：复用网页编译"]
    Data --> ExtensionBuild
    Assets --> ExtensionBuild
    ExtensionBuild --> Extension["extension/：本地脚本 · MV3 清单 · 静态资源（移除网页 SW）"]
    Main["main.js"] --> Init["init.js：装配业务模块"]
    Init --> State["state/store.js：内存状态"]
    Init --> Modules["modules/：书签、设置、搜索、天气、壁纸"]
    Modules --> Utils["utils/：数据清洗、目录索引、存储"]
```

- `main.js`：启动初始化与构建指纹校验；业务间通过模块导入调用。
- `init.js` 与 `events.js`：应用初始化与跨业务全局事件装配。
- `state/store.js`：持有 `state`、`modalState`、`pageData` 普通可变对象，由调用方显式更新并触发渲染；`pageData` 在 `init()` 初始化当前语言目录，不在配置求值期选择语言相关默认书签。
- `state/dom.js`：集中缓存 DOM 节点，规则见 [AGENTS.md](../AGENTS.md#实现约束)。
- `core/` 与 `utils/`：浏览器专用交互直接使用标准 DOM API；供 Node 静态检查或纯模型测试加载的共享模块按实际需要保留环境判断，不在测试运行器中伪造全局浏览器环境。
- **构建指纹与首屏注入**：`scripts/build.cjs` 从 `package.json` 读取版本号，为每次构建生成统一构建 ID（写入 HTML 与 JS 前 256 字节内及 `sw.js`）；网页版引用不可变的 `app-builds/<构建 ID>.js`，启动时指纹失配即中止初始化。CSS 在内存中编译并内嵌；`src/index.html` 通过 `replaceOnce()` 消费唯一构建插槽注入配置与脚本（配置来自 `config/backgrounds.js`、`config/themes.js`、`config/engines.js`、`config/engine-icons.js`、`config/engine-head.js`、`config/weather-icons.js`、`utils/weather-head.js`），插槽缺失、重复或空 CSS 会阻断构建。
- **资源指纹与原子发布**：网页构建在 `image-builds/<24位SHA-256>/` 为 `icons/` 顶层 PNG 与 `wallpapers/` 顶层 AVIF 生成不可变副本（同时保留原路径兼容旧页面），并在首屏脚本注入路径映射；扩展不生成指纹副本。发布流程在锁内编译到临时目录、保留旧入口引用的版本化脚本、原子替换 `dist` 链接并回收前版，同时支持通过 `GLASS_PREVIOUS_DEPLOY_URL` 与 `npm run build:deploy` 保留线上旧脚本。
- **Chrome 扩展构建**：`scripts/build-extension.cjs` 复用网页编译，在临时目录将内联脚本外置为本地 `bootstrap-*.js` 与 `app.js`、用 `src/extension/manifest.json` 替换 PWA 清单并移除网页 SW 与托管文件；通过编译标记 `window.__GLASS_EXTENSION__` 让搜索联想改走 JSON `fetch` 并裁掉 JSONP 分支。扩展与网页拥有独立存储来源，不共用 LocalStorage / IndexedDB。

### 工程脚本模块格式约定 (.cjs vs .mjs)

构建、发布、本地服务及其辅助模块使用 CommonJS `.cjs`（同步调用 esbuild / 子进程，保持发布流程线性）；静态检查、图标同步、W3C 校验、截图等独立工具使用 ES 模块 `.mjs`（可直接 `import()` `src/js/config/` 业务配置）。具体以文件扩展名为准。

## 书签与设置状态

### 多语言

- 界面字典位于 `config/locales/`（`en.json`、`zh-CN.json`），语言列表与键在 `config/language.js`。构建将界面字典注入首屏 `window.__GLASS_I18N__`，目录翻译 `catalog-*.json` 随延迟脚本在 `init.js` 挂载；有效语言按手选（`glass_language`）、浏览器偏好、英文回退确定，首屏预渲染与运行时共用同一翻译接口处理 `data-i18n` 与白名单属性。
- 完整书签库只维护在 `bookmarks.json`（使用国际通用入口），`catalog-zh-CN.json` 仅记录中文入口覆盖及已移除旧地址的 `legacyUrl`（供 `canonicalBookmarkUrl()` 兼容旧数据，不参与跳转），`catalog-en.json` 提供英文名称、简介、可选 `url` 覆盖及英文默认 `defaultBookmarks`。`localizeBookmarkUrl()` 在打开、搜索与导航时按语言解析目标链接，存储、导出和去重统一使用共享 URL。
- 引擎偏好、天气与搜索的多语言契约：首屏与运行时共用 `config/engines.js`（中文默认 Bing，英文默认 Google，已保存偏好优先）；天气新缓存仅存天气码、日期与数值并带语言标记，渲染时按语言生成文案；Wikipedia 搜索按界面语言切换中英文站。
- 翻译消息须使用完整句子且不存 HTML，先翻译再 `escapeHtml()`，URL 使用 `safeUrl()`；扩展 `_locales` 由共用字典生成。新增语言需补齐字典、注册项、服务映射与 `data-i18n` 回归（若含 RTL 须另行布局验收），时制、单位与时区不随语言自动切换。

### 书签、分类与设置草稿

```mermaid
flowchart LR
    Saved["pageData.bookmarks"] -->|打开设置并复制| Draft["modalState.draftBookmarks"]
    Draft -->|编辑、增删、重排| Draft
    Draft -->|collectEditData| Clean["清洗后的书签数组"]
    Clean -->|完成| Persist["saveUserBookmarks · LocalStorage"]
    Clean -->|导出| JSON["JSON 书签备份"]
    Draft -->|取消| Discard["丢弃书签草稿"]
```

- **书签存储与索引**：`bookmarks.json` 经 `config/constants.js` 载入，`init()` 完成目录本地化；`modules/bookmarks/bookmarks.js` 负责派生、保存与渲染快捷书签。LocalStorage 的 `glass_bookmarks` 一次写入版本、URL 顺序及名称/简介/图标的稀疏覆盖（缺省继承目录，显式空串表示清空，改换网址时只保留名称覆盖）；读取时通过 `canonicalBookmarkUrl()` 与 `normalizeBookmark()` 兼容旧版 `userBookmarkKeys` / `userCustomMeta` 并按 `bookmarkUrlKey()` 去重，恢复默认先写默认标记再尽力清理旧键。`utils/category-catalog.js` 在目录或语言变化时重建索引；导出备份格式 `1.1` 携带 `overrides`。
- **导航预热与延迟图标**：导航书签图片先以 `data-nav-src` 占位，由壁纸恢复后的空闲任务按视口上限预取前几类本地图标，切入导航或滚动时按需激活；冷切入通过 `.nav-initial-entry` 与 `.nav-bookmark-with-desc` 配合 `content-visibility: auto` 延后离屏卡片内部绘制。`bookmarks-nav.js` 持有单一高亮动画并在退出/唤醒/减弱动效时清理；离开导航归零滚动位置后静默重置侧栏状态。
- **草稿、编辑器与挑选器**：`state/bookmark-draft.js` 集中维护 `modalState.draftBookmarks` 的增删改排，保存与导出只读内存草稿（`bookmark-drag.js` 统一鼠/触拖拽与 `bookmark-motion.js` 的 FLIP）。挑选器 `bookmark-picker.js` 复用目录卡片与图片节点，仅在目录变化时重建。
- **设置会话与提交顺序**：`modules/settings/settings.js` 协调保存，`settings-session.js` 负责阶段切换。点击「完成」先等待当前壁纸预览完成，再按**书签 → 暗度 → 切屏动效 → 壁纸 → 语言**顺序提交。提交使用会话基线，支持 Web Locks 串行比较与写入；冲突或部分失败时保留草稿并推进已成功项基线。语言变化在其余设置落盘后刷新生效；点击「取消」丢弃草稿并作废待完成的图片/导入任务。还原出厂设置与清缓存同样锁定会话（清缓存前明确提示刷新会丢弃草稿）。

| 模块 | 职责 |
| :--- | :--- |
| `modules/settings/settings.js` | 设置弹窗打开、顺序提交与语言切换协调 |
| `modules/settings/settings-session.js` | 设置会话状态、阶段锁、选项卡切换、草稿重基与书签草稿校验 |
| `modules/settings/settings-controls.js` | 语言弹窗与壁纸直链输入，包括确认、取消和关闭清理 |
| `modules/settings/settings-data.js` | 书签导入导出、还原出厂设置与离线缓存清理 |
| `modules/settings/settings-static-modals.js` | 快捷键速查与开源致谢弹窗内容与开关 |
| `modules/bookmarks/bookmark-editor.js` | 草稿行渲染、计数及收集 |
| `modules/bookmarks/bookmark-picker.js` | 目录挑选器的开关、卡片复用及可选状态更新 |
| `modules/settings/settings-events.js` | 设置控件事件、草稿字段更新、局部反馈和拖拽装配 |
| `modules/bookmarks/bookmark-drag.js` | 鼠标与触屏重排、迟滞判定 |
| `modules/bookmarks/bookmark-motion.js` | 书签行删除退场与共用 FLIP，按行取消或接管动效 |
| `core/motion.js` | Web Animations API 动画收尾与减弱动效偏好响应 |
| `core/dialogs.js` | 共用确认框，不依赖设置或壁纸业务 |

## 壁纸与主题

- **模块分工**：`modules/wallpaper/wallpaper.js` 与 `wallpaper-store.js` 管理选择、上传校验（限制见 `config/constants.js`，解码通过后保留原图）、预设预取与提交队列；`core/wallpaper-renderer.js` 管理双层交叉淡入与解码复用；`core/theme-engine.js` 管理主题采样与浏览器外壳颜色。
- **存储划分**：壁纸内容（Data URL / URL）与预设索引仅存 IndexedDB `wallpaperSelection`（等待事务 `complete`）；LocalStorage 仅存轻量预设索引与首屏提示 `glass_wallpaper_meta`（`appearance` 字段含主题色、暗度与采样宽高比），不写入 Base64。首帧预设底色共用 `config/themes.js` 与 `config/backgrounds.js`。
- **异步隔离与取消语义**：设置内预览保留原画面引用，点击「取消」或关闭设置即作废读取/解码任务并恢复原画面；弹窗外快捷键切换直接落盘。各写入入口共用提交队列并在支持 Web Locks 时与提示写入串行，检查会话与任务编号，防止迟到的图片或旧重置覆盖当前草稿/新选择。切屏期间推迟自定义壁纸采样，待切屏结束后处理当前壁纸。

## 切屏与页面生命周期

- **状态与输入**：`core/screen-state.js` 管理 `state.currentSection`（`start` / `nav`）与过渡锁，通过 CSS 状态类、`inert` 及无障碍属性隔离离屏内容；首屏从 SessionStorage 恢复 `data-screen`。`core/screen-input.js` 累计短窗滚轮位移（阈值与静默窗口见 `config/constants.js`）及触屏位移/平均速度识别切屏；内容未到达边界时不切屏，交互控件与带修饰键手势不参与切屏。
- **过渡不变量**：所有切屏入口在动画期间不反转、不重启、不排队，完成后统一走收尾回调（减弱动效立即完成）；切屏前清除卡片 3D 倾斜并在过渡期间暂停卡片指针反馈，返回时在列表退场后归零导航滚动位置。
- **唤醒与时钟**：`events.js` 统一处理 `pageshow`（BFCache 恢复）与 `visibilitychange`，清理残留交互态，调用 `reconcileScreenState()` 校准屏幕，刷新时钟/天气并触发 SW 更新检查；页面隐藏时停止时钟计时器，恢复后重绘并校准下一整分钟。
- **合成层与性能边界**：Chrome（`.is-chrome`）为双屏保留 `will-change: transform` 与离屏玻璃结构以减少重复切屏绘制开销，非 Chrome 仅在 `body.is-screen-transitioning` 期间申请合成提示；桌面 Chrome 在窗口尺寸稳定后于后台静默预光栅化已构建的导航图层。`core/gestures.js` 与 `core/motion.js` 驱动悬停高光与 3D 倾斜（每帧只处理最后命中的卡片，触摸输入清除倾斜），`blur` / `pagehide` 添加 `body.tab-blurred` 并在下次用户交互解除。Safari 专项基准见 [2026-10-23 测试记录](./reports/2026-10-23-safari-performance.md)。

## 浮层与无障碍

- `core/overlay-stack.js` 维护 LIFO 浮层栈，覆盖非模态面板与原生 `<dialog>` 模态弹窗；Escape 由 `events.js` 交栈顶关闭，遮罩点击由对应浮层处理。
- 模态弹窗通过 `showModal()` / `close()` 与业务栈同步（由浏览器处理顶层显示、背景隔离与 Tab 导航，栈负责锁定 body 滚动），开启模态时收起背景浮层并拒绝期间背景浮层入栈；退栈立即归还焦点（触发元素失效时选择可用回退焦点），CSS 仅保留退场画面；指针操作触发的模态弹窗打开/关闭仅对当前非输入焦点暂隐焦点环。
- 非模态浮层入栈时由栈同步可见态、`inert`、`aria-expanded`（按 `aria-controls`）及外部点击关闭。

## 离线缓存与更新

本节适用于网页版；Chrome 扩展随包离线打开，不注册网页 Service Worker。部署作用域、缓存池命名与 `ACTIVATE_UPDATE` 消息常量由 `utils/offline-cache.js` 与 `sw.js` 共用，配额与超时由 `sw.js` 管理。

| 缓存 | 内容与策略 |
| :--- | :--- |
| `CORE_STORAGE` | 按 worker scope 与构建版本隔离，应用文档和脚本缓存优先，清单后台重验证，安装时预存核心资源 |
| `FAVICON_CACHE` | 外部图标缓存优先；网络请求有超时，激活和写入后按 120 条上限 FIFO 淘汰，配额不足时先淘汰再重试 |
| `CONTENT_IMAGES` | 同一部署目录内按完整指纹地址跨构建复用图片，最多 200 条。内容变化时请求新地址，清理离线图片时一并删除 |
| `IMG_CACHE` | 固定路径的同源图片按 worker scope 与构建分池，先查缓存再请求网络；保留上一版供网络失败或服务端错误时回退 |

- **安装、回收与修复**：安装时以 `no-cache` 校验文档与构建指纹，残缺构建拒绝安装；默认壁纸可跨构建复用同指纹缓存。`activate` 仅回收记录清单内的旧版池，保留当前与最新已激活池（及迁移期旧 `app.js` 池）与跨版本指纹图片池；同源图片/图标的并发请求共享未完成任务。核心资源在运行期发现缺失或指纹失配时尝试补齐，失败返回独立恢复页。设置中的「清理离线图片缓存」按当前部署 scope 删除图片池，保留版本化核心池与共享图标池。
- **更新流程**：`core/service-worker-updates.js` 在启动、唤醒、联网及前台定时以 `updateViaCache: 'none'` 检查更新；新版默认保持 waiting 并显示“有新版本”，确认期间版本被替换时自动请求重新确认，用户确认后发送 `ACTIVATE_UPDATE` 由 Worker 校验资源并 `skipWaiting()`；接管前若发起页出现新草稿、弹窗或搜索输入，则暂缓刷新等待再次确认。
- **本地图标与同步**：预设书签图标使用同源 `./icons/<host>.png`。`scripts/sync-icons.mjs` 校验并补齐缺失/损坏项（`--check-only` 只校验不下载，可配合 `sips` 转换），与 `lint` 共用 `scripts/icon-png.mjs` 检查尺寸、块校验和与压缩图像数据；前端加载失败由捕获阶段监听尝试 Google S2 并最终回退首字母徽标。

## 搜索与天气

### 搜索

```mermaid
flowchart LR
    Input["搜索框输入"] -->|关键词| Local["即时匹配本地书签"]
    Input -->|关键词| Remote["复用联想缓存，或防抖后向当前引擎请求"]
    Local --> Suggestions["候选列表"]
    Remote -->|成功| Suggestions
    Remote -->|失败时沿用本地匹配| Suggestions
    Suggestions -->|选择书签| Bookmark["打开书签网址"]
    Suggestions -->|选择联想词| Results["打开搜索引擎结果页"]
    Input -->|直接提交关键词| Results
    Input -->|提交完整网址| Link["判断能否作为图片打开"]
    Link -->|普通网址| Website["打开原网址"]
    Link -->|提交图片网址| ImageSearch["由 Bing 或 Google Lens 展示搜图结果"]
    File["选图、拖入或粘贴单张图片"] -->|浏览器处理后通过表单上传| ImageSearch
```

- **模块边界**：`utils/bookmark-search.js` 负责纯数据匹配与排序（按共享 URL 索引中英文书签名，使用支持相邻交换的编辑距离容错，参数见 `config/constants.js`）；`modules/search/search-suggestions.js` 负责候选渲染；`search-suggest-net.js` 负责联想缓存与传输；`search.js` 负责引擎切换与提交分流；`search-events.js` 负责控件事件与输入法组词隔离。
- **传输与竞态隔离**：网页版 Bing/Google 使用 JSONP、Wikipedia 使用 CORS `fetch`，Chrome 扩展三引擎均走 `fetch`（权限见 `manifest.json`）。同引擎与查询共享未完成请求及短期缓存（合法空结果也缓存）；请求序号 `activeSuggestReqId`、防抖与输入法组词状态共同隔离过期响应，选中打开直接读取内存候选。
- **链接直达与以图搜图**：完整 HTTP(S) 或 `//` 地址跳过联想，提交时先识别图片后缀或无来源尝试识别图片（超时后回退打开原网址）。相机选图、拖入与单图粘贴共用 multipart 表单上传（Wikipedia 回退当前语言默认引擎），Bing 缩小转码 JPEG 后上传，Google Lens 通过 `no-referrer` 同源内嵌文档表单提交原图；以图搜图不改写默认引擎偏好且不落盘。所有提交共享提交序号，编辑、切引擎或打开设置即作废在途异步提交。

### 天气

```mermaid
flowchart LR
    Start["启动、回到前台或定时检查"] --> Cache["读取本地预报缓存"]
    Cache -->|启动时有可用缓存，或缓存仍有效| Display["显示缓存天气"]
    Cache -->|过期、缺失或失配| Location["复用有效位置缓存，或按出口 IP 定位"]
    Manual["手动刷新"] -->|跳过缓存有效期| Location
    Location -->|得到坐标或可沿用已知坐标| Forecast["向 Open-Meteo 请求预报"]
    Location -->|无法取得坐标| Fallback["保留可用旧天气，或提示重试"]
    Forecast -->|成功| Save["按当地时区展示并保存预报"]
    Forecast -->|失败| Fallback
```

- **模块与数据源**：`modules/weather/weather-service.js` 负责 IP 定位（中文优先 IPIP + Open-Meteo 地名转坐标，失败或英文直接使用 `ipwho.is`）与 Open-Meteo 预报请求，有效期与阈值见 `constants.js`；`utils/weather-model.js` 与 `weather-data.js` 转换实况与按地点时区/日期索引的预报，`utils/weather-view.js` 与 `weather-head.js` 负责首屏与运行时渲染（图标映射在 `config/weather-icons.js`）。
- **状态与安全边界**：`modules/weather/weather.js` 串行协调定位、预报与发布，支持已知地点临时预览、地点确认后覆盖旧预报，以及失败回退已有画面；打开浮层时保留操作按钮节点仅替换数据区，设置重置中止请求并清除位置、预报与温标偏好。数值经 `weatherNum()` 清洗、时间经 `weatherTime()` 校验、地点文本安全转义。

## 安全与验证边界

- **内容安全与 CSP**：动态 HTML 文本经 `escapeHtml()` 转义；`safeUrl(url, forHtmlAttr)` 校验 HTTP(S)、图片 Data URL 及本地图标路径（原生 DOM 属性赋值传 `false`，拒绝返回 `#`）。网页与扩展的 CSP 及扩展 `host_permissions` 统一由 `scripts/content-security-policy.cjs` 生成（网页将内联脚本及 JSON-LD 的 SHA-256 哈希加入 `script-src`，策略同步写入产物 HTML 与 `_headers`；扩展仅允许本地脚本，主机权限仅授予 Bing 与 Google 联想服务，具体路径由 `connect-src` 限制）。
- **测试边界与生产隔离**：生产构建裁除 `testing/bridge.js`，测试仅在开启 `window.__GLASS_TEST__ = true` 的测试会话快照中挂载。
- **扩展回归范围**：`infra-chrome-extension.test.mjs` 在会话目录构建扩展并通过 CDP 在独立配置中加载验证，联想使用固定数据，不替代真实第三方接口联网走查。
- **HTML / CSS 静态校验**：`npm run test:w3c`（`scripts/validate-w3c.mjs`）读取根目录 `dist/`，通过 Nu（默认 W3C 公共服务，CI 通过 `W3C_VALIDATOR_URL` 使用本地服务）校验 HTML，并用 Stylelint 18 校验内嵌样式块；退出码 `0` 通过、`1` 阻断错误、`2` 校验未完成（需重试）。
- **类型检查范围**：`npm run typecheck` 通过 JSDoc 与 `types.d.ts` 覆盖 `tsconfig.json`（页面源码与 `test/types/contracts.js`）、`tsconfig.sw.json`（`sw.js`）、`tsconfig.scripts.json`（`scripts/`、`test/support/` 与 `test/run.mjs`）与 `tsconfig.tests.json`（`test/*.mjs` 宽松配置）；`npm test` 默认只执行前两套配置。
- **其他专项**：生命周期约束通过页面行为测试验证；Service Worker 测试执行真实构建后的 `dist/sw.js` 升级与并发流程。
