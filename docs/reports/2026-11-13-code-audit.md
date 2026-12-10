# Glass Start 代码审计

**审计基准**为 2026-11-13 的 `main`，版本 `5.5.5`，提交 `bbcdf8a4a22dd89184aff39d20d8b1e401c5425a`。覆盖网页版与 Chrome MV3 扩展。生产源码、配置和现有测试未改动。

确认 **6 项 P2、7 项 P3**。P2 表示有具体操作会造成主要功能中断、错误保存或明显卡顿。P3 表示影响限于特定输入、异常响应、辅助技术或开发环境。审计覆盖范围内没有确认可直接触发的生产环境远程代码执行、扩展越权或不可恢复的数据丢失。

## P2

### 1. 双标签页清理离线缓存后，第二次刷新可能进入 503

在 Chrome 打开两个受 Worker A 控制的标签页，将测试服务切到构建 B。在其中一页点击设置中的「刷新离线缓存」，保持另一页打开。操作后的首次刷新显示 B，注册仍保有活跃的 A 和等待中的 B。再次普通刷新，A 尝试修复已删除的核心缓存。服务器只提供 B 的文档，A 因指纹不符返回 503 修复页。实测点击修复按钮可激活 B 并恢复页面。

清理先删除该 scope 的核心池，注销后仍有旧客户端。新页面重新注册时旧控制器可能继续服务。建议在可接管的 Worker 就绪前保留活跃版本核心资源，由接管流程回收。现有清理回归可扩展到双标签页和部署切换。 [设置清理](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/settings.js#L665) · [页面注册](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/core/service-worker-updates.js#L133) · [核心资源修复](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/sw.js#L310) · [现有回归](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/test/data-settings-save.test.mjs#L543)

### 2. 快捷书签较多时，移动端首屏无法滚到搜索框和末尾书签

在 Chrome 模拟 `390 × 844` 并开启触屏，通过设置的文件输入导入 48 个有效书签并保存。持久化和 DOM 均有 48 条，搜索框的纵向范围是 `-97` 到 `-49` CSS 像素，末尾 8 条完全在视口外。手指上滑进入分类导航，首屏和文档的滚动位置都保持为 0。普通 8 条默认书签在 `740 × 320` 横屏模拟下也会把时钟完全挤出视口。

首屏使用固定视口高和垂直居中，快捷书签网格随行数扩张，根节点隐藏溢出，首屏手势直接切换到下一屏。建议保证首屏内容在溢出时能纵向滚动，并让切屏手势等待内容滚到边界。回归应通过设置导入多行书签，再检查短视口中的搜索框和首尾书签是否可达。 [首屏与网格](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/index.html#L180) · [网格](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/index.html#L284) · [全局溢出](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/styles/page.css#L59) · [屏幕高度](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/styles/page.css#L147) · [首屏手势](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/core/screen-input.js#L183) · [W3C Reflow 指南](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)

### 3. 一次壁纸预览失败会持续阻断其他设置保存

在 Chrome 修改书签名，提交返回 404 的图片直链，等待外观页显示错误。连续点击两次「完成」，书签都未落盘，设置仍打开。重新选择一张可用的预设后，书签才保存。已有自定义壁纸的用户缺少在保留原壁纸的同时放弃失败选图、继续保存其他修改的入口。

失败任务仍是当前壁纸任务。每次保存都会读到同一个失败结果，在校验书签和提交任何设置前返回。建议提供放弃失败选图的操作，恢复上一次成功预览或已保存壁纸。远程图片预览还只等待加载或解码回调，代码没有应用层超时。 [设置保存](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/settings.js#L504) · [等待当前任务](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/wallpaper.js#L326) · [加载与失败路径](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/wallpaper.js#L365)

### 4. 最新直链校验失败后，较早的请求仍可覆盖并保存壁纸

在 Chrome 提交一个响应被延迟的可用直链，随后再次打开直链输入并提交无效文本。界面提示地址无效。释放第一个请求后点击「完成」，IndexedDB 实际保存了较早提交的图片。

新直链在校验失败时直接返回，旧任务仍是当前任务，完成后会更新壁纸草稿。文件 MIME 校验也存在同类早退路径，浏览器复现使用直链。建议新提交时先作废仍在处理的旧选择，同时保留已经成功的草稿。 [直链校验](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/settings.js#L288) · [迟到的草稿发布](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/wallpaper.js#L384) · [文件校验](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/wallpaper.js#L510)

### 5. 本地联想保留旧高亮，回车却执行网页搜索

在生产网页构建中输入 `githu`，按 ↓ 选中 GitHub，再输入 `b`。复用的 GitHub 节点仍高亮且 `aria-selected="true"`，输入框已清除 `aria-activedescendant`。按 Ctrl+Enter 实际在新标签页执行 Bing 搜索 `github`。

渲染先清空选中索引，随后复用本地候选节点，最后丢弃旧选中节点的引用。建议在复用之前清除旧节点的样式和选中属性，再按现有策略恢复选中项。回归应同时断言高亮、ARIA 和实际打开的地址。 [选中索引](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search.js#L425) · [本地节点复用](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search.js#L443) · [更新焦点引用](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search.js#L484) · [回车行为](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search-events.js#L149)

### 6. 粘贴长查询可阻塞首屏输入

在生产网页中用正常的存储记录加载一条 4,024 字符的有效书签 URL。用 Chrome 的原生输入粘贴 4,001 字符的近似查询，从 `beforeinput` 到应用输入处理返回约 **463 ms**。对相同算法的 Node 单条候选复现中，约 8,000 字符耗时约 **1.65 s**，最终保留的矩阵约 **256 MB**。

本地匹配在网络防抖前同步执行。长词的近似比较最多试三个前缀，每次填充完整编辑距离矩阵，缓冲区只扩不缩。建议限制参与模糊匹配的词长度，保留原查询用于精确匹配和提交，或用现有最大允许距离约束矩阵计算范围。 [输入事件](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search-events.js#L64) · [同步本地匹配](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search.js#L569) · [矩阵分配](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/utils/bookmark-search.js#L17) · [前缀比较](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/utils/bookmark-search.js#L76)

## P3

| 问题 | 证据与修复方向 |
| --- | --- |
| 输入法组词时按 Tab，搜索联想留在页面 | 在 Chrome 用 CDP 开始组词后发出原生 Tab。焦点已到清空按钮，联想仍展开且报告忙碌。组合态跳过全局按键分发，`compositionend` 又启动请求。应在焦点确实离开搜索交互时收起联想，并保留鼠标选项及新标签打开的行为。 [组合态分发](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/events.js#L151) · [组词结束](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search-events.js#L47) · [Tab 处理](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/search-events.js#L154) |
| IP 备用定位接受越界坐标 | Chrome 响应夹具令 `ipwho.is` 返回 `91,181`，应用覆盖原有效地点缓存并发起越界预报请求。预报收到 400 后保留旧预报，下次读取会忽略越界地点。让该分支使用已有的坐标范围校验。 [校验函数](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/weather.js#L113) · [备用分支](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/weather.js#L215) · [地点落盘](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/weather.js#L589) |
| 导入省略图标会覆盖预设本地图标 | 通过设置导入只有名称和 URL 的 GitHub 书签并保存，实际将 `https://a.favicon.im/github.com` 写入覆盖记录，替换随包的 `./icons/github.com.png`。这会产生外部请求，随包图标也无法用于该条快捷书签的离线显示。导入需保留显式图标和缺省图标的区别。 [字段清洗](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/utils/bookmark-model.js#L110) · [导入派生](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/bookmarks.js#L80) |
| IndexedDB 同步打开失败后，当前页不能重试 | Chrome 故障注入令 `indexedDB.open()` 只在第一次同步抛出 `SecurityError`。恢复原生方法后，读取仍返回 `null`，写入返回 `false`，底层打开总次数仍为 1。Promise 执行器内清空的引用被外层赋值写回。可在缓存 Promise 前调用 `open()`，或在结算后清理本次引用。 [打开与异常处理](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/utils/idb.js#L12) |
| 分类侧栏把目录跳转暴露为页签 | Chrome 无障碍树显示 1 个 `tablist`、13 个 `tab`、13 个同时存在的 `tabpanel`，13 个按钮都进入顺序 Tab 导航。实际交互是滚动到同页分类并标记当前分类。建议用目录链接和 `aria-current="location"` 表达，保留滚动联动。 [侧栏结构](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/index.html#L323) · [分类渲染](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/bookmarks.js#L406) · [跳转逻辑](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/src/js/modules/bookmarks.js#L492) · [W3C Tabs Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) |
| 本地预览可经符号链接读取产物根目录外文件 | 临时夹具按真实构建选项复制指向外部标记文件的符号链接，使用原预览服务请求后得到 HTTP 200、CORS `*` 和完整内容。当前 Git 未跟踪此类链接，触发条件是本地静态资源目录引入了链接。构建可拒绝静态资源树中的链接，或由服务核对解析后的实际路径是否在产物目录内。 [资源复制](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/scripts/build.cjs#L126) · [路径检查](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/scripts/server.cjs#L132) · [CORS](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/scripts/server.cjs#L193) · [监听地址](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/scripts/server.cjs#L304) |
| 无 `sips` 时，图标同步将坏 PNG 当成可用 | 在隔离 PATH 下运行真实 CLI，只有合法头尾和尺寸、缺少 `IDAT` 的 57 字节文件被原样复用，退出码为 0。无 `sips` 的下载分支也只用头尾和尺寸判断。建议校验图像数据，并补上无 `sips` 的损坏文件用例。 [PNG 检查](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/scripts/sync-icons.mjs#L118) · [下载回退](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/scripts/sync-icons.mjs#L178) · [现有回归](https://github.com/leosdcn/glass-start/blob/bbcdf8a4a22dd89184aff39d20d8b1e401c5425a/test/infra-icon-sync.test.mjs#L102) |

## 验证记录

| 检查 | 结果 |
| --- | --- |
| `npm run lint` | 43 项通过，包括 DOM 缓存、CSS、资源、多语言和扩展域名权限。 |
| `npm test` | 33 个测试文件共 133 项通过，无失败或跳过。包含页面和 Worker 类型检查、网页构建、Chrome MV3 扩展构建与浏览器回归。默认沙箱禁止监听回环端口，使用临时本地服务和独立 Chrome 配置的获准执行通过。 |
| `./node_modules/.bin/tsc --project tsconfig.scripts.json` | 通过，补齐测试入口以外的工程脚本类型检查。 |
| `npm run test:w3c` | Nu HTML 0 错误、0 警告。Stylelint 0 错误、0 警告。Nu 自带 CSS 引擎的 72 条诊断按现有流程由通过的 Stylelint 样式块检查裁定。 |
| `npm audit` | npm 公告数据库报告锁定依赖 0 条已知漏洞。应用包无第三方运行时 npm 依赖。 |
| 专项复现 | Chrome 157、Node 26.13.0。使用临时浏览器配置、回环 HTTP 服务、响应夹具与移动触屏模拟。构建和服务边界问题在临时目录复现。 |

源码走查覆盖启动与唤醒、时钟、切屏与输入、浮层与焦点、设置与书签、壁纸与主题、天气与搜索、多语言、安全输出、离线更新、构建发布、开发服务、扩展清单、图标工具、CI 和回归覆盖。第三方接口做了有限的 HTTP 响应抽查，实际托管环境响应头和 Chrome 端真实第三方联网链路未完整走查。Chrome 无障碍验证使用键盘、DOM 和无障碍树，未使用读屏器。
