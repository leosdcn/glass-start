# Glass Start 全模块审计记录

2026-11-10 · 审计基线 `f8f38b5` · Chrome 157

## 以前的检查为何漏掉这些问题

已有审计确实发现过天气缓存、旧书签字段和模态焦点问题。今天发现的缺口发生在不同的组合条件下。既有指纹测试覆盖安装和等待激活，已激活版本的导航快路径当时只检查缓存响应的成功状态。并发请求测试曾验证同一 URL 只下载一次，淘汰测试则验证单次扫描的 FIFO 结果。两者都没有把新写入安排在扫描取得快照之后。干净 CI 构建也没有本地发布测试所依赖的前一份 `dist`。参见[稳定性审查](./2026-11-06-v5.5.0-stability-audit.md)和[现有测试与架构](../ARCHITECTURE.md)。

Git 历史也表明问题来自不同阶段。淘汰合并代码在 `b08aa81`（2026-10-22）引入，旧导航快路径可追溯到 `7a97f0b`（2026-10-24），本地前版脚本保留在 `ea444e9`（2026-11-09）引入。审计时应区分已长期存在的边界缺口与近期新增链路的缺口。

## 审计基线复现的问题

| 优先级 | 复现与结果 | 代码入口 |
| --- | --- | --- |
| P2 · 编辑错误导致书签丢失 | 保持其他书签有效，将一条已保存书签的地址改成 `https://`，点击「完成」。设置正常关闭，原书签从已保存列表消失。实测从 8 条减到 7 条。既有回归覆盖全部书签无效时拒绝保存。 | [草稿清洗](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/modules/bookmark-editor.js#L128)、[保存入口](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/modules/settings.js#L485)、[混合草稿回归](https://github.com/leosdcn/glass-start/blob/4fc4854a07cc1580844a3ef121c5138d09829953/test/data-settings-save.test.mjs#L595-L613) |
| P2 · 部分格式异常的天气响应污染落盘记录 | 先缓存有效的 21°，再让预报返回 HTTP 200，包含有效的 19° 和 `daily.time: [{"toString":null}]`。应用保留当前画面上的 21°，却已落盘 19° 和异常日期。刷新后详情初始化抛出类型错误，自动更新没有发出请求。此处使用本地响应夹具。 | [预报转换](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/utils/weather-model.js#L106)、[日期比较](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/utils/weather-model.js#L160)、[落盘与渲染顺序](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/modules/weather.js#L580) |
| P3 · 两个标签页之间会写错壁纸首帧提示 | B 先打开设置，A 随后保存第二张预设壁纸。B 只改暗度并保存。IndexedDB 保持第二张，LocalStorage 提示却被写回第一张。刷新时实测先预载第一张，再从 IndexedDB 恢复第二张。 | [暗度提交与首帧提示](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/modules/wallpaper.js#L176-L182)、[首帧读取](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/index.html#L74) |
| P3 · 分类 JSON 的展开操作会让合法导入失败 | 同一份数据由 150,000 个应跳过的空条目和 1 条有效书签组成。使用扁平数组导入能进入确认页，放进单个分类的 `bookmarks` 数组却提示解析错误。分类路径把整个数组展开成一次函数调用的参数。 | [分类导入](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/modules/settings.js#L397) |
| P3 · 联想展开时 Tab 无法继续页面焦点导航 | 在真实 Chrome 中让搜索框显示联想，连续发送 6 次 Tab、6 次 Shift+Tab，焦点一直停在搜索框。Escape 关闭列表后 Tab 可以离开。原先的 Tab 循环与 combobox 的标准键盘模式有差异。 | [按键处理](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/modules/search-events.js#L129)、[快捷键说明](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/config/constants.js#L168)、[W3C Combobox 模式](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/#keyboardinteraction) |
| P3 · 浏览器解析为同一地址的书签仍会重复 | 导入 `https://example.test/` 和 `https://EXAMPLE.TEST:443/`，草稿保留两条。基线用 URL 解析验证主机，却仍用原字符串去重。 | [URL 标识](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/utils/bookmark-model.js#L21-L27)、[去重](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/src/js/utils/bookmark-model.js#L117-L123) |

另有一处验证工具的使用陷阱。`npm test -- data-i18n-unit data-pure-models` 只运行第一个筛选对应的 4 个用例并成功退出。文档只约定一个文件名片段，运行器对额外参数没有提示。审计记录应核对实际运行的测试文件。参见[测试运行器](https://github.com/leosdcn/glass-start/blob/f8f38b5df53612e2e326fbb806ea330894f388bd/test/run.mjs#L10)。

## 八类模块的覆盖记录

| 范围 | 本轮检查与下一轮应补的情形 |
| --- | --- |
| 业务功能 | 对照书签编辑、导入、搜索和天气入口，复现混合有效/无效数据与格式异常。后续单独核对每种搜索引擎的真实响应和错误契约。 |
| 界面与交互 | 复查弹窗焦点、双屏边界、真实键盘联想。后续组合覆盖输入法、触摸、减少动效与异步返回时的交互。 |
| 应用生命周期 | 复查首次启动、混版拒绝、BFCache 恢复、刷新前后状态。后续组合覆盖后台页恢复与未完成编辑、网络请求并存的情形。 |
| 状态与持久化 | 复现双标签页暗度与壁纸状态不一致，复跑壁纸事务与失败恢复。后续扩大到跨标签页的重置、取消和部分提交。 |
| 缓存与离线 | 复跑 Worker 升级和离线恢复。既有缓存审计的复现与修复以 `f8f38b5` 为基线。后续补多次发布后旧客户端回归。 |
| 配置与国际化 | 核对语言匹配、目录稳定标识、首屏配置装配，复跑双语模型测试。后续逐个核对首帧、刷新后和运行时三处语言是否一致。 |
| 构建与发布 | 复跑并发构建、强制中断恢复、旧版脚本保留及 Chrome 扩展打包。实际托管发布仍需在发布流程运行后验收。 |
| 安全与质量验证 | 复跑输出安全、CSP、扩展权限和模块依赖约束，核对测试选择器的实跑范围。后续按真实输入入口盘点哪些验证只覆盖了固定夹具。 |

后续逐模块记录入口、状态拥有者、用户可见结果、失败后留下的数据、已有测试及实测证据。测试矩阵优先组合正常输入与错误输入、旧数据与新版本、两个标签页、慢请求或失败请求。涉及保存的路径，同时比对 UI、持久化记录和重载后的结果。

## 审计基线验证

- 审计基线此前完整通过 127 项测试。审计时在同一基线另复跑了 11 个相关测试文件，共 37 项通过。
- 新问题在隔离的 Chrome 会话和本地测试服务复现。搜索键盘使用 CDP 原生输入，天气异常使用固定响应。

## 修复与回归验证

| 问题 | 修复后的回归结果 |
| --- | --- |
| 无效书签草稿 | 混合有效行和无效行时保留草稿和原有保存记录。全空的新行可跳过。 |
| 异常天气数据 | HTTP 200 响应含非法日期时保留有效缓存。带历史坏缓存重载时，Chrome 跳过旧值、自动刷新并保存新预报。 |
| 壁纸首帧提示 | B 标签页保存暗度后，IndexedDB 和重载时的首帧提示都指向 A 标签页已保存的壁纸。 |
| 大分类导入 | 含 150,000 个空条目及 1 条有效书签的分类 JSON 正常进入导入确认。 |
| 联想键盘导航 | 方向键选择联想项，Tab 和 Shift+Tab 继续移动页面焦点。 |
| 等价书签地址 | 同址保留首条及其元数据，路径、查询参数、片段或协议不同的地址可分别保留。 |
| 测试筛选 | 多个片段合并匹配，重叠的文件只执行一次，无法匹配的片段会导致命令报错。 |

保存前使用 Node.js 26.13.0 和 Chrome 157 重新执行全量验证。

| 检查 | 结果 |
| --- | --- |
| `npm run lint` | 32 项通过。 |
| `npm test` | 129 项通过，0 失败、0 跳过。包含应用和 Service Worker 类型检查、网页与扩展构建、Chrome 回归和新增的天气坏缓存重载用例。天气异常回归使用本地响应夹具。 |
| `npm run test:w3c` | 在线 Nu 的 HTML 校验和 Stylelint 的内嵌 CSS 校验均为 0 错误、0 警告。Nu 另有 71 条诊断，均来自已通过 Stylelint 的内嵌样式块。 |
| `npm run test:visual` | 8 个 Chrome 布局场景通过，抽查了桌面快捷键面板和移动首屏截图。 |
| `npm run test:icons` | 15 项通过，135 个预设书签图标全部从本地加载并成功解码。 |
