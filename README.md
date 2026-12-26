<p align="center">
  <img src="./public/icons/app/logo.svg" width="84" height="84" alt="Glass Start Logo">
</p>

<h1 align="center">Glass Start — 通透起始页</h1>

<p align="center">
  极简纯净的毛玻璃浏览器起始页，支持网页版与 Chrome 新标签页扩展。
</p>

<p align="center">
  <a href="./README.en.md"><img src="https://img.shields.io/badge/Language-English-blue?style=flat&logo=googletranslate&logoColor=white" alt="English Documentation"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GPL v3"></a>
  <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?logo=tailwindcss&logoColor=white" alt="Tailwind CSS"></a>
  <a href="#-核心特色"><img src="https://img.shields.io/badge/Runtime-No_Dependencies-success.svg" alt="Runtime: No Dependencies"></a>
  <a href="#-核心特色"><img src="https://img.shields.io/badge/PWA-Offline--Capable-orange.svg" alt="PWA: Offline-Capable"></a>
</p>

<p align="center">
  <a href="https://goldcoast.dpdns.org/" target="_blank" rel="noopener noreferrer">
    <strong>⚡ Cloudflare 在线演示</strong>
  </a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://leosdcn.github.io/glass-start/" target="_blank" rel="noopener noreferrer">
    <strong>🌐 GitHub 在线演示</strong>
  </a>
</p>

<p align="center">
  <img src="./docs/assets/preview-start.webp" alt="Glass Start 首屏起始页预览" width="840">
</p>

<p align="center">
  <img src="./docs/assets/preview-nav.webp" alt="Glass Start 次屏分类书签预览" width="840">
</p>

---

## 目录

- [✨ 核心特色](#-核心特色)
- [🚀 快速开始与部署](#-快速开始与部署)
- [🧩 Chrome 新标签页扩展安装](#chrome-新标签页扩展)
- [📖 用户指南与个性化定制](#-用户指南与个性化定制)
- [🛠️ 开发者与贡献者指南](#️-开发者与贡献者指南)
- [📚 核心技术文档索引](#-核心技术文档索引)
- [📄 开源协议与免责声明](#-开源协议与免责声明)

---

## ✨ 核心特色

- 🧩 **Chrome 新标签页扩展**：将 Glass Start 设为新标签页，代码、图标与预设壁纸随扩展打包；目前支持[本地加载安装](#chrome-新标签页扩展)；
- 🪐 **Liquid Glass 外观**：高光、毛玻璃背景与按压缩放动效；
- 🎬 **双屏切换**：起始页显示时钟与搜索，导航页显示分类书签；两屏平滑切换，底部内容渐隐；
- 🕊️ **纯净无干扰**：无广告植入、商业推广链接或热搜信息流；项目本身不追踪用户行为，也不设置数据埋点；
- 🌤️ **天气与预报**：无需 API Key，通过 IP 定位与地名解析获取位置，支持缓存展示和多日预报；
- 🌐 **中英文界面**：跟随浏览器或手选语言，覆盖界面、天气和内置书签目录，保留用户自定义文字；
- ⚡ **零运行时依赖**：生产页面不依赖 npm 运行时库；内联预渲染减少刷新闪烁，加载速度取决于设备、缓存与网络；
- 🖼️ **壁纸预览与保存**：内置高清壁纸可循环切换，支持上传本地图片（限 10 MB，原图写入 IndexedDB）、图片直链与遮罩暗度调节；设置内预览后点击“完成”保存，快捷键切换立即保存；
- 🛡️ **安全防护**：使用 Content Security Policy (CSP)、动态 HTML 文本转义与 `safeUrl` 协议过滤；部署时需按托管平台要求配置 `public/_headers` 中的响应头规则；
- 📱 **网页版 PWA 离线支持**：Service Worker 按核心资源、外部图标和同源图片三类分池缓存，已缓存资源可离线使用；安装入口与支持程度取决于浏览器。

---

## 🚀 快速开始与部署

本项目可构建为 Chrome 新标签页扩展，也可作为纯前端静态应用部署；网页响应头与子路径部署需按托管平台要求配置。从源码构建需要 Node.js 24.x（至少 24.15.0）或 26 及以上版本，以及 npm。

### Chrome 新标签页扩展

**下载安装**：下载发布说明中的扩展 ZIP，按说明安装或更新。安装包版本见 ZIP 文件名。本文功能说明跟随源码版本，如需该版本，请按下方步骤构建。 [源码版本](./package.json) · [GitHub Releases](https://github.com/leosdcn/glass-start/releases/latest)

**从源码构建**：执行以下命令。

```bash
npm ci
npm run build:extension
```

在 Chrome 地址栏打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择项目根目录下生成的 `extension/` 文件夹。新建标签页即可使用 Glass Start；如 Chrome 提示确认新标签页更改，请选择保留。

扩展使用 Manifest V3，代码、图标和预设壁纸均打包在本地；天气和在线搜索联想需要联网，仅 Bing 和 Google 的搜索联想服务申请主机权限。不读取浏览器书签、历史记录或网页内容。自定义壁纸和设置保存在扩展自己的本地存储中，不自动与网页版共享或跨设备同步。网页版导出的书签 JSON 可以在扩展设置中导入；该备份不包含壁纸和偏好设置。

扩展依靠随包资源离线打开，不注册网页版的 Service Worker，也不显示网页版本更新提示。设置中的「重新加载页面」刷新当前页面的临时状态，并保留已保存的书签、壁纸和设置。远程壁纸、天气与在线联想仍受网络可用性影响。

更新源码后重新执行 `npm run build:extension`，在扩展管理页点击「重新加载」并重新打开新标签页。保持文件夹路径不变并直接重载，可保留本地数据；移除扩展会删除其存储。`npm run build` 仍只生成网页版 `dist/`，两种构建互不覆盖。扩展安装包目前仅通过 GitHub Release 分发，尚未上架 Chrome 应用商店。

扩展回归测试：`npm test -- infra-chrome-extension`。测试通过 CDP 在独立临时配置中实际加载扩展，需要支持 `Extensions.loadUnpacked` 的新版 Chrome。覆盖新标签页替换、首屏底色与主题恢复、三引擎联想、设置保存和离线重载；联想响应使用固定数据，不代表真实第三方接口联网验证。

### Cloudflare Pages 自动部署
1. Fork 或上传本项目到你的 GitHub 仓库；
2. 在 **[Cloudflare Dashboard](https://dash.cloudflare.com/)** 创建 Pages 项目并连接 Git 仓库（入口以[官方静态站点指南](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/)为准）；
3. 选择你的仓库，构建配置如下：
   - **Framework preset**: `None`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
   - **环境变量**：`NODE_VERSION=24`，跟随 24.x 维护版本，实际版本须至少为 24.15.0；配置方式见[构建环境文档](https://developers.cloudflare.com/pages/configuration/build-image/)。
4. 保存并部署。后续推送到配置的生产分支会触发更新；生产分支按实际仓库选择，不一定是 `main`。

生产构建可设置 `GLASS_PREVIOUS_DEPLOY_URL` 为生产站点入口，并使用 `npm run build:deploy`，以便把当前线上 HTML 引用的版本化脚本带入下一次发布。

### Cloudflare Workers 静态资源部署

也可以使用 [Workers 静态资源](https://developers.cloudflare.com/workers/static-assets/)托管同一份网页。运行 `npm run build` 后，在仓库根目录用已登录的 Wrangler 执行 `npx wrangler deploy`。仓库的 [wrangler.jsonc](./wrangler.jsonc) 指定 Worker 名称为 `glass-start`，静态资源目录为 `dist`。部署前请核对目标账号和名称。上面的 Pages 方式只需在控制台配置构建与输出目录。

### Vercel / Netlify / GitHub Pages
- **Vercel / Netlify**：导入 Git 仓库，选择符合 `package.json` 要求的 Node.js 版本，并安装开发依赖。构建命令设为 `npm run build`，输出目录设为 `dist`。响应头规则按各平台的配置方式设置。
- **GitHub Pages**：仓库已提供 [CI 与发布工作流](./.github/workflows/ci.yml)。启用仓库的 Actions，并在 Settings ➔ Pages 选择 GitHub Actions；日常推送和 PR 运行 lint、类型检查、纯单元测试、安全与模块边界检查、构建管线测试、Chrome 冒烟测试（页面生命周期、Service Worker 升级、设置保存、扩展构建与运行）、网页构建与 W3C 校验。手动运行时勾选 `run_full_tests` 会将冒烟测试替换为全量 Chrome 回归测试。推送到 `main` 或在 `main` 手动运行通过后，会发布已验证的 `dist/`，并保留当前线上 HTML 引用的版本化脚本。修改发布分支或流程时参考[官方自定义工作流指南](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。若从分支发布，需将产物放在发布分支根目录或 `/docs`，不能直接选择 `/dist`。

`public/_headers` 的响应头规则需要托管平台支持；GitHub Pages 不应用该文件，页面仍使用 HTML meta CSP。meta CSP 与 HTTP CSP 响应头共同生效，响应头不能放宽 meta 中的限制；仅支持响应头的 `frame-ancestors`、缓存及其他安全头也不会由 meta 替代。部署后应核对实际 HTTP 响应，不能仅凭产物中存在 `_headers` 判断规则生效。

网页构建会在 `image-builds/` 中生成带内容指纹的预设壁纸、缩略图和书签 PNG。部署时请上传完整的 `dist/`。支持自定义响应头的平台可对 `/image-builds/*` 设置 `Cache-Control: public, max-age=31536000, immutable`。部署到子目录时，相应调整规则前缀。原始 `icons/` 和 `wallpapers/` 路径供旧页面使用，仍应重新验证。Service Worker 可以在同一部署目录内跨版本复用指纹相同的图片。

### 本地预览与离线使用
安装锁定的开发依赖后启动本地预览：
```bash
npm ci
npm run preview
```
`npm run preview` 会构建并启动 HTTP 服务。使用终端显示的地址访问页面；HTTPS 或 localhost 下可注册 Service Worker，完成资源缓存后可断网使用已缓存内容。实时天气、网络联想和外部网站仍需网络。直接双击 `dist/index.html` 使用 `file://` 时不具备 Service Worker 离线缓存能力。

---

## 📖 用户指南与个性化定制

### 1. 双屏滚动与屏幕切换
- **滚轮 / 滑动**：在首屏向下滚动或用手指上滑，内容可滚动时先滚到末尾，再继续进入「导航页」；在导航页顶部向上滚动或下滑即可回到「起始页」。
- **快捷按钮**：点击导航页顶部的「起始页」按钮可返回首屏。
- **键盘翻页**：未打开阻止翻页的弹窗或面板，且未在其他输入框编辑时，按 `PageDown` / `↓` 前往导航页；导航内容位于顶部时，按 `PageUp` / `Home` / `↑` 返回首屏。搜索框有联想列表时，方向键优先选择联想。

### 2. 智能搜索与快捷跳转

- **盲打即搜**：在首屏直接键入字母或数字，搜索框自动获得焦点并接收输入。
- **混合联想**：预设书签支持用目录中的中英文名称检索。本地书签结果先显示，搜索引擎联想随后补充。网络结果取决于服务可用性，已有缓存时可直接展示。
- **输入法组词**：组词期间保留已经展开的网页联想，方向键和回车由输入法处理。确认文字后，网页联想按完整查询更新。
- **键盘挑选**：用 `↑` / `↓` 挑选候选，按 `Enter` 打开选中项。`←` / `→` 取消选中并移动光标，此时按 `Enter` 搜索输入框中的文字。
- **新标签打开**：按 `Cmd + Enter`、`Ctrl + Enter` 或 `Alt + Enter` 可在新标签页中打开选中项或执行搜索。
- **多引擎切换**：点击搜索框左侧图标，可切换 Bing、Google、Wikipedia 等搜索引擎。没有保存的偏好时，中文默认 Bing，英文默认 Google；用户已保存的选择优先。
- **以图搜图**：搜索框为空时，点右侧的相机选图。有文字时，右侧显示清空按钮。也可以把图片拖到搜索框，或在搜索框内按 `Cmd + V` / `Ctrl + V` 粘贴已复制的图片。当前引擎为 Bing 或 Google 时，使用对应的图片搜索服务。选了 Wikipedia 时，中文界面用 Bing，英文界面用 Google Lens。
- **链接直达**：输入完整的 `http://`、`https://` 或以 `//` 开头的网址后按回车，例如 `https://example.com`。仅输入 `example.com` 会按关键词搜索。图片网址交给当前搜图引擎，其余网址在图片识别失败或超时后打开原地址。

### 3. 默认书签维护
**共享书签目录与中文默认快捷书签维护在根目录 `bookmarks.json`**：
```json
{
  "bookmarks": [
    {
      "name": "GitHub",
      "url": "https://github.com",
      "icon": "./icons/github.com.png"
    }
  ],
  "categories": [
    {
      "id": "work",
      "name": "办公协作",
      "icon": "./icons/emoji/memo.svg",
      "bookmarks": [
        {
          "name": "GitHub",
          "url": "https://github.com",
          "desc": "代码托管与协作",
          "icon": "./icons/github.com.png"
        }
      ]
    }
  ]
}
```
以上为结构示例；英文分类名、书签名与简介维护在 `src/js/config/locales/catalog-en.json`。`bookmarks.json` 是唯一的完整书签库，URL 使用国际通用入口；中文入口差异维护在 `catalog-zh-CN.json`，英文入口差异维护在 `catalog-en.json`。各语言书签可选的 `url` 字段只决定打开地址，保存、导出和去重统一使用共享 URL。支持自动选择语言的网站直接使用共享入口；不再用于跳转的旧中文地址以 `legacyUrl` 保留，仅用于兼容已保存的链接。旧中文预设链接读取时兼容为共享 URL，保留自定义文字与顺序，下次保存时更新存储。

- **`bookmarks`**：中文首屏默认快捷书签列表（包含 `name`、`url`、`icon`）。
- **`categories`**：导航页分类列表，包含稳定标识 `id`、分类名 `name`、图标 `icon` 及分类书签 `bookmarks`；新增或修改分类时，同步英文目录中的分类 ID。
- **`name`**：中文界面优先使用服务的官方中文名，无官方中文名时使用原名。英文界面的书签名可在 `catalog-en.json` 中指定。
- **`desc`**：精简的副标题。`bookmarks.json` 中纯中文 <= 12 字，含英数混排 <= 16 字符；英文目录简介 <= 28 字符（含空格、标点），由 lint 校验。字符上限不保证在所有卡片宽度下都完整显示。
- **`url`**：使用官方 HTTPS 地址，优先直达目标页面并减少不必要的跳转。
- **`icon`**：预设书签统一使用同源路径 `./icons/<domain>.png`，从本站加载或读取缓存。同步脚本根据书签 URL 的主机名抓取图标，使用 `sips` 转换为正方形 PNG，并回写本地路径；`icon` 字段不是自定义下载源。
- **英文默认入口**：`src/js/config/locales/catalog-en.json` 的 `defaultBookmarks` 定义英文首屏的 URL 顺序，复用共享目录条目；URL 不重复，数量与中文默认入口一致。未保存快捷书签配置时采用对应语言的默认值；已有保存配置不会因切换语言被替换，重置书签会恢复当前语言的默认入口。
- **验证与构建**：新增书签或修改 URL、图标来源后，运行 `npm run sync:icons`，再运行 `npm run lint`；同步脚本复用合规图标，仅补齐缺失或损坏项。仅修改名称、简介、排序或删除书签时，只运行 lint。功能改动按 [AGENTS.md](./AGENTS.md#验证) 验证；`npm run build` 将书签数据与本地图标打包到 `dist/`。

#### 预设书签筛选标准

预设书签面向大众日常需求，不以开发者工具或热门商业平台为主要新增方向。宁可少收录，也不为凑齐分类降低质量。

- **收录范围**：不收录购物网站，以及体验差、诱导付费或限制繁多的网盘；避免广告密集、弹窗遮挡、强制跳转和诱导下载的网站。
- **使用门槛**：优先打开就能用、尽量无需登录或下载、普通人无需专业背景即可理解的工具。
- **实用价值**：免费部分应能完整解决一个问题，相比现有书签有明确的新用途，广告克制且不打断主要操作。
- **维护方式**：不为凑数而新增书签；留意日常反复搜索的需求，某个工具多次解决实际问题后，再考虑收录。

运行 `npm run sync:icons:refresh` 可重新下载全部图标，并用 macOS `sips` 转换为正方形 PNG。

### 4. 设置与备份

点击右下角设置按钮，可编辑首屏快捷书签、调整外观并管理数据。导航分类仍由 `bookmarks.json` 维护。

- **完成 / 取消**：「完成」保存快捷书签、壁纸、背景暗度、切屏动效与语言；「取消」放弃未提交的草稿并恢复已保存的壁纸，也会作废仍在读取、加载或解码的壁纸任务。保存不是跨所有存储项的原子事务，失败前已经保存的更改仍然生效，其余草稿保留在面板内供重试。弹窗外使用快捷键切换壁纸会立即保存。
- **界面语言**：在设置弹窗右上角选择「自动（跟随浏览器）」、简体中文或 English，点击「完成」保存。实际界面语言变化时，页面会刷新。界面、天气、内置分类和书签简介随语言切换，用户改写和导入的文字保留原文。首次使用默认跟随浏览器，不支持的语言回退英文。网页与扩展分别保存语言偏好，离线也可切换。时间保持 24 小时制。温度默认摄氏度，可在天气详情中切换摄氏度／华氏度。扩展管理页名称跟随 Chrome 的语言，PWA 安装名称保留默认元数据。
- **导出 / 导入**：导出当前快捷书签草稿，包含尚未点击「完成」的书签修改及目录继承信息。导入 JSON 后确认替换草稿，再点击「完成」生效。备份不包含壁纸图片、外观或搜索偏好。
  导出格式为 `{ version, exportDate, bookmarks }`，当前格式版本为 `1.1`。导入也接受书签数组或含 `categories[].bookmarks` 的目录 JSON。重复链接保留首个有效条目。
- **离线图片缓存 / 还原初始设置**：缓存清理处理当前部署的离线图片，同源其他部署和网页共享图标池保留。已注册的 Service Worker 继续使用核心缓存，版本接管后按现有规则回收旧缓存。清理离线图片缓存会重新加载网页。扩展也可手动重新加载页面，两种操作都会丢弃未保存的草稿。确认还原后清除自定义快捷书签、壁纸与偏好；提交期间暂时禁用编辑、保存和取消，完成或失败后解除限制。操作前可先导出书签。

### 5. 键盘快捷键

按 `Cmd/Ctrl + /` 打开应用内快捷键面板，查看完整键位与平台提示。

---

## 🛠️ 开发者与贡献者指南

这是我的第一个正式开源项目，仍在持续学习和完善中。欢迎反馈问题、提出建议，也欢迎通过 Pull Request 一起改进。参与贡献请先阅读 [贡献指南](./CONTRIBUTING.md)。

> “如无必要，勿增实体。”——开发与贡献请优先最小必要修改，避免过度设计。

`src/index.html` 是两种构建共用的模板。网页版通过开发服务预览，部署时使用 `dist/`；扩展版需构建后在 Chrome 中加载 `extension/`，开发服务不自动重建扩展。修改构建脚本或其加载的辅助脚本后，需重启开发服务。模块职责、状态流和缓存策略见 [ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

### 开发环境要求

- 需要使用 Node.js 24.x（至少 24.15.0）或 26 及以上版本及随附的 npm；版本范围为 `^24.15.0 || >=26.0.0`，与 Stylelint 18 的要求保持兼容。测试驱动使用 Node 原生 `fetch` 和 `WebSocket`，请遵循 `package.json` 的 Node 版本要求。安装或恢复依赖使用 `npm ci`。
- 浏览器回归测试需要 Google Chrome。可通过 `CHROME_PATH` 指定安装路径，例如 `CHROME_PATH="/path/to/chrome" npm test`。项目以 Chrome 为浏览器验收基准，移动视口及触摸交互通过 Chrome CDP 模拟；日常开发、全面测试及发布均不要求 Safari/iOS 真机走查。
- 下载后的图标转换使用 macOS 原生 `sips`。没有 `sips` 的环境仍可构建、托管并验证合规 PNG 的同步行为。没有 `sips` 时检查 PNG 块校验和及压缩图像数据，图片转换仍由 `sips` 完成。
- 安装依赖、下载或刷新图标和 W3C 在线校验需要网络；仅复用本地图标时不请求外部图标服务。

先用 `node --version` 确认当前环境；`engines` 声明不会自动切换 Node，`start.command` 也只检查 Node 命令是否可用。CI 使用工作流指定的 Node 24 LTS 版本，Cloudflare 部署示例跟随符合要求的 24.x 维护版本。

### 版本号维护

版本号以 `package.json` 为唯一来源，网页版本徽章和扩展清单在构建时自动读取。更新版本时执行以下命令，将 `<新版本号>` 替换为目标版本：

```bash
npm version <新版本号> --no-git-tag-version --ignore-scripts
```

命令自动同步 `package.json` 与 `package-lock.json`，不创建提交或 Git 标签，也不执行版本钩子；无需手改 HTML 或扩展清单。重新构建后，产物才会显示新版本。发布前验证按 [AGENTS.md](./AGENTS.md#验证) 执行。

### 本地开发工作流

```bash
# 1. 安装开发依赖（含 Tailwind CLI、esbuild 和 TypeScript）
npm ci

# 2. 启动本地开发服务 (监听修改并自动重建，支持局域网访问；页面需手动刷新)
npm run dev

# 本地 HTTPS 使用 HTTP/2，兼容 HTTP/1.1 客户端。需提供本地证书，如使用 mkcert 签发。
npm run dev:https

# 3. (仅新增书签或修改 URL、图标来源时) 同步书签图标至 public/icons/ 目录
npm run sync:icons

# 4. 按改动范围验证，具体规则见 AGENTS.md；文档修改无需运行测试
# 以下是局部逻辑修改的示例，筛选片段应替换为实际相关测试
npm run lint
npm test -- data-settings-save

# 5. 需要部署或检查网页生产产物时构建
npm run build

# 扩展开发：构建后在 Chrome 扩展管理页重新加载，并重新打开新标签页
npm run build:extension
```

验证范围以 [AGENTS.md](./AGENTS.md#验证) 为准，局部修改优先运行直接相关测试。`npm test -- <文件名片段> [更多片段]` 执行任一片段匹配的测试文件，每个文件只运行一次。任一片段没有匹配时会报错。运行器检查类型，并按需在独立会话目录构建测试快照。仅匹配[运行器明确列出的纯单元测试](./test/support/test-selection.mjs)时跳过构建。无参数的 `npm test` 执行全套，用于高风险跨模块改造、发布或明确要求全量验证的场景。

`test:ui`、`test:data`、`test:infra` 和 `test:lifecycle` 都按文件名片段筛选。例如，`npm run test:ui` 匹配名称中含 `ui` 的测试，也会运行 `infra-build-pipeline` 和 `infra-sw-update-ui`。

CI 用 `--include-unit` 在筛选测试时加入全部纯单元测试，用 `--publish-dist` 在构建测试快照时同步生成待部署的 `dist/`。测试服务从会话目录读取网页快照和同指纹测试脚本，扩展回归也在其中构建。用 `npm run build` 生成项目根目录的 `dist/`，用 `npm run build:extension` 生成供日常安装的 `extension/`。设置 `CHROME_PROFILE_DIR` 可指定 Chrome 测试配置的父目录，每个会话只清理自己创建的子目录；通过 `GLASS_TEST_CONCURRENCY` 可自定义并发测试进程数（默认根据 CPU 核心数自适应，上限 4，CI 为 1），`GLASS_TEST_TIMEOUT` 可调整单个测试超时熔断阈值（本地默认 60000ms，CI 默认 120000ms）。

升级开发组件时同步维护 `package.json` 与 `package-lock.json`；`npm ci` 按锁文件复现版本，`^` 声明的是允许更新的范围，不会让每次 `npm ci` 自动升级。Tailwind 与其 CLI 保持版本一致；它们虽然是开发依赖，升级仍可能改变生成的 CSS，须重建并验证受影响的网页和扩展布局。Stylelint 升级则需核对规则迁移与对应校验回归。

发布前先运行 `npm run build`，再运行 `npm run test:w3c` 校验本轮生成的 `dist/`。它用 Nu 检查 HTML，用 Stylelint 检查内嵌样式。命令默认连接 W3C 公共服务，可用 `W3C_VALIDATOR_URL='http://127.0.0.1:8888/?out=json' npm run test:w3c` 使用已启动的本地 Nu 服务。CI 使用固定镜像的本地 Nu 检查本轮构建产物。

请求以页面 canonical 地址提供 `Content-Location`，避免同源资源的 CSP 误报。验证其他部署时可用 `W3C_DOCUMENT_URL=https://example.com/start/ npm run test:w3c` 覆盖来源地址，提交内容仍为本地产物。真实错误退出码为 1，服务或工具异常为 2。校验不能替代浏览器表现和实际托管响应头检查。

`npm run typecheck` 覆盖网页、Service Worker、工程脚本和顶层测试文件。`npm run test:unit` 无需构建或 Chrome。各功能对应的测试筛选片段见架构索引。 [类型检查范围](./docs/ARCHITECTURE.md#安全与验证边界) · [按问题定位](./docs/ARCHITECTURE.md#按问题定位)

`npm run benchmark` 构建并评测首次与多轮切屏帧间隔，默认评测本地生产产物；页面自身的天气等网络请求仍按应用行为发生。参数、统计口径及无头浏览器限制见 [切屏评测说明](./docs/TRANSITION_BENCHMARK.md)。

`npm run lint` 使用 Acorn 检查 DOM 引用，使用 PostCSS 检查 CSS 声明及嵌套关系；同时检查 `!important` 是否仅用于减弱动效规则，以及毛玻璃属性的前缀顺序。这些解析工具仅供开发检查，不进入网站产物。

`npm run test:icons` 通过标准测试运行器构建并执行导航回归，检查预设图标的同源路径、解码和延迟加载。`npm run lint:fix` 仅修复脚本支持的机械规则。[Safari 专项冒烟清单](./docs/SAFARI_SMOKE_CHECKLIST.md) 仅在用户明确要求时使用。

构建后执行 `node scripts/capture-preview.mjs` 可更新中文 README 截图；添加 `--lang=en` 可更新英文截图。

> 💡 **macOS 便捷启动**。首次运行前执行 `npm ci`，随后双击根目录的 `start.command`。脚本构建项目并在普通 Chrome 中打开预览（未安装时打开默认浏览器）。`SSL_CERT` 和 `SSL_KEY` 指定的证书优先。自动模式复用覆盖当前本机及局域网地址的证书，或用 `mkcert` 签发并保存到 `.cert/`。签发失败时会复用现有证书并标出它未覆盖的地址。没有证书时以 HTTP 启动。通过其他设备访问 HTTPS 时，该设备也须信任签发证书的根 CA。临时 Chrome 配置可使用 `node scripts/server.cjs --isolated --auto-https`，自定义 Chrome 路径用 `CHROME_PATH` 指定。

---

## 📚 核心技术文档索引

- 🏛️ **[docs/ARCHITECTURE.md (架构说明)](./docs/ARCHITECTURE.md)**：模块组织、状态流、浮层管理、缓存与页面生命周期。
- 🤖 **[AGENTS.md (AI 编程工程准则)](./AGENTS.md)**：项目修改边界、实现约束与分级验证流程。
- 🧭 **[docs/SAFARI_SMOKE_CHECKLIST.md (Safari 专项冒烟清单)](./docs/SAFARI_SMOKE_CHECKLIST.md)**：可选的 Safari/iOS 专项参考，不属于默认验收或发布要求。
- ⏱️ **[docs/TRANSITION_BENCHMARK.md (切屏帧间隔评测)](./docs/TRANSITION_BENCHMARK.md)**：生产产物首次与多轮切屏耗时、rAF 帧间隔与降速压测口径。
- 🗂️ **[验证依据](./docs/ARCHITECTURE.md#目录速查)**：必要的修复、验证及性能记录位于 `docs/reports/`；历史结果不代替当前版本验收。

本项目文档以简体中文版为主要维护版本，英文版为翻译。如有歧义或不一致，请以中文版为准，欢迎提交翻译修正。项目开源许可仍以 [LICENSE](./LICENSE) 原文为准。

---

## 📄 开源协议与免责声明

Copyright (C) 2026 leosdcn

本项目代码采用 [GNU General Public License v3.0](./LICENSE) (GPL-3.0-or-later) 协议开源；第三方素材按各自许可与权利声明使用。

网页与扩展构建均会将根目录 `LICENSE` 原文复制为产物中的 `LICENSE.txt`，并附带 [SOURCE.txt](./public/SOURCE.txt)，提供项目版权、许可标识与源码仓库地址。部署或分发扩展时请保留这些文件；发布修改版本时，请同步提供与该版本对应的源码及构建说明。

- **在线演示**：本项目提供的在线页面用于项目演示与功能体验，可能随开发调整、暂停或停止提供，不承诺持续可用。需要长期使用时，建议自行部署。
- **第三方商标与图标**：预设书签涉及的各网站名称、品牌标识及 Logo（包括但不限于 `public/icons/` 和 `bookmarks.json`）版权归原权利人所有，本项目仅作个人索引与客观展示，不拥有任何商标权利。收录不代表原权利人认可、关联或赞助本项目，GPL 不授予第三方商标使用权。
- **外部链接**：预设书签及图标用于网站识别、导航与项目功能展示。外部网站的内容、隐私政策及服务由其运营方负责，请用户自行判断后访问。
- **壁纸资源**：`public/wallpapers/` 内置壁纸及缩略图由 Unsplash 图片转换而来，适用 [Unsplash License](https://unsplash.com/license)，不以本项目 GPL 协议重新授权。该许可允许商业及非商业使用，但禁止未经实质修改直接出售图片，或汇集图片以复制类似或竞争服务；具体以原许可为准。
- **公共服务**：天气预报、地名搜索与搜索联想功能依赖第三方公开免费服务，不保证其服务持续可用性与准确性。
- **数据与隐私**：自定义书签与偏好保存在当前浏览器的 LocalStorage 中，上传壁纸在浏览器内处理并存入 IndexedDB，不上传至服务器。清除浏览器数据可能导致这些内容丢失，请按需备份。搜索联想可能在输入时向当前搜索引擎发送查询内容。以图搜图会将图片数据或图片链接发送给 Bing 或 Google Lens。天气功能通过 IP 定位服务获取位置，并向 Open-Meteo 发送地名或经纬度。网络壁纸及第三方图标加载会请求相应服务，图标请求可能包含目标网站域名；相关数据处理规则以各服务的隐私政策为准。
- **自行部署**：部署者应核对第三方素材许可、API 使用条件及托管平台的数据处理规则。默认使用的 Open-Meteo 免费接口限非商业用途，并有请求限额；商业部署需另行选择符合其[服务条款](https://open-meteo.com/en/terms)的方案。其天气数据采用 [CC BY 4.0](https://open-meteo.com/en/licence) 许可，使用时仍须遵守署名等要求；数据许可与接口服务使用条件分别适用。
- **问题反馈**：如发现链接失效、内容异常，或认为项目涉及您的合法权益，请通过项目 [Issues](https://github.com/leosdcn/glass-start/issues) 反馈相关页面及问题说明。涉及个人信息或其他敏感材料时，请勿公开提交，可先通过 Issues 请求私密联系方式。维护者将核实并酌情更正、移除或作出说明。

### 第三方图标许可

| 素材 | 使用位置 | 来源与许可 |
| :--- | :--- | :--- |
| Heroicons | `src/svg/sprite.svg` 中标注的界面图标，部分属性按界面需求调整 | [Tailwind Labs / Heroicons](https://github.com/tailwindlabs/heroicons)，Copyright (c) Tailwind Labs, Inc.；[完整 MIT 许可](./public/licenses/heroicons-MIT.txt) |
| Twemoji | `public/icons/emoji/` 中的本地表情 SVG，文件名按项目用途命名 | [Twemoji 项目及贡献者](https://github.com/jdecked/twemoji)；图形采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，见[上游图形许可](https://github.com/jdecked/twemoji/blob/main/LICENSE-GRAPHICS) |

Heroicons 与当前使用的 Tailwind CSS 具有相同的版权声明及 MIT 许可文本，共用 `public/licenses/heroicons-MIT.txt`。网页与扩展构建时该文件均随静态资源复制到产物中的 `licenses/heroicons-MIT.txt`，部署或分发扩展时请保留。上述第三方素材不以本项目的 GPL 协议重新授权；应用内“开源致谢”提供对应许可链接。

### 内置壁纸来源

以下壁纸已逐张核对 Unsplash 作品页、作者及原图，对应[壁纸配置](./src/js/config/backgrounds.js)中的来源和同名 AVIF 大图、`-thumb.avif` 缩略图。项目使用的图片经过缩放与 AVIF 压缩；中文名称为项目内展示名称。

| 文件 | 名称 | 作者 | 作品页与原图 |
| :--- | :--- | :--- | :--- |
| `bg1.avif` | 暮色山峦 | JOHN TOWNER | [作品页](https://unsplash.com/photos/aerial-photo-of-brown-moutains-JgOeRuGD_Y4) · [原图](https://images.unsplash.com/photo-1477346611705-65d1883cee1e) |
| `bg2.avif` | 溪谷晨曦 | Bailey Zindel | [作品页](https://unsplash.com/photos/river-in-yosemite-valley-at-low-light-NRQV-hBF10M) · [原图](https://images.unsplash.com/photo-1506744038136-46273834b3fb) |
| `bg3.avif` | 星空雪山 | Benjamin Voros | [作品页](https://unsplash.com/photos/snow-mountain-under-stars-phIFdC6lA4E) · [原图](https://images.unsplash.com/photo-1519681393784-d120267933ba) |
| `bg4.avif` | 峰峦破晓 | Urban Vintage | [作品页](https://unsplash.com/photos/landscape-photography-of-mountain-hit-by-sun-rays-78A265wPiO4) · [原图](https://images.unsplash.com/photo-1469474968028-56623f02e42e) |
| `bg5.avif` | 天际立面 | Sean Pollock | [作品页](https://unsplash.com/photos/low-angle-photo-of-city-high-rise-buildings-during-daytime-PhYq704ffdA) · [原图](https://images.unsplash.com/photo-1486406146926-c627a92ad1ab) |
| `bg6.avif` | 极简回廊 | Nastuh Abootalebi | [作品页](https://unsplash.com/photos/hallway-between-glass-panel-doors-yWwob8kwOCk) · [原图](https://images.unsplash.com/photo-1497366754035-f200968a6e72) |
| `bg7.avif` | 紫韵流光 | Milad Fakurian | [作品页](https://unsplash.com/photos/blue-orange-and-yellow-wallpaper-E8Ufcyxz514) · [原图](https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe) |
| `bg8.avif` | 梦幻流彩 | Rodion Kutsaiev | [作品页](https://unsplash.com/photos/a-close-up-of-water-droplets-on-a-window-pVoEPpLw818) · [原图](https://images.unsplash.com/photo-1550684848-fac1c5b4e853) |

截至 2026 年 10 月 27 日，上述 8 个作品页均标明适用 [Unsplash License](https://unsplash.com/license)，允许免费用于商业及非商业用途，包括复制、修改与分发；不得未经实质性修改直接出售图片，或汇集图片以复制类似、竞争性图片服务。这些壁纸单独适用其素材许可，不以本项目的 GPL 协议重新授权。
