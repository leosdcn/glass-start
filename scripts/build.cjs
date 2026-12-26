const { appScriptPath, referencedWebBuild, scriptFingerprint, htmlFingerprint, BUILD_FINGERPRINT_PREFIX_BYTES } = require('../src/js/utils/build-identity.js');
const { watchFiles } = require('./watch.cjs');
const { replaceOnce, injectDocumentShell } = require('./html-template.cjs');
const { getContentSecurityPolicy, readImageSearchUploads } = require('./content-security-policy.cjs');
const { publishWebBuild, ensureSignalHandlers } = require('./publish-build.cjs');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { randomBytes, createHash } = require('node:crypto');

/**
 * ==============================================================================
 * Glass Start — 生产环境构建打包脚本 (build.cjs)
 * ==============================================================================
 * 从源码编译样式和 ES 模块，生成带版本指纹的 HTML、Service Worker 与静态资源。
 * 应用、内联脚本和样式统一使用 esbuild；编译或压缩失败即终止构建。
 */

// 终端格式化排版与 ANSI 彩色工具
const { c, HR_DOUBLE, logSection, logItem } = require('./terminal.cjs');

// 路径常量定义
const ROOT_DIR = path.resolve(__dirname, '..');
const PATHS = {
    root: ROOT_DIR,
    src: path.join(ROOT_DIR, 'src'),
    srcIndexHtml: path.join(ROOT_DIR, 'src', 'index.html'),
    srcCss: path.join(ROOT_DIR, 'src', 'styles', 'main.css'),
    srcSvg: path.join(ROOT_DIR, 'src', 'svg', 'sprite.svg'),
    srcMainJs: path.join(ROOT_DIR, 'src', 'js', 'main.js'),
    dist: path.join(ROOT_DIR, 'dist'),
    bookmarksJson: path.join(ROOT_DIR, 'bookmarks.json'),
    pkgJson: path.join(ROOT_DIR, 'package.json'),
    license: path.join(ROOT_DIR, 'LICENSE'),
    sw: path.join(ROOT_DIR, 'sw.js'),
    public: path.join(ROOT_DIR, 'public')
};

// 构建性能与产物体积基线观测指标
let buildMetrics = {
    stages: { css: 0, assets: 0, js: 0, html: 0 },
    sizes: { cssKb: '0', jsKb: '0', htmlKb: '0', modules: 0 }
};

function resetBuildMetrics() {
    buildMetrics = {
        stages: { css: 0, assets: 0, js: 0, html: 0 },
        sizes: { cssKb: '0', jsKb: '0', htmlKb: '0', modules: 0 }
    };
}

// 构建统一使用 esbuild；编译或压缩失败直接报告，不使用正则降级。
const esbuild = require('esbuild');

/** @param {string} jsCode */
function minifyJsCode(jsCode) {
    return esbuild.transformSync(jsCode, {
        minify: true,
        target: 'es2020',
        charset: 'utf8',
        legalComments: 'none'
    }).code;
}

/** @param {string} cssCode */
function minifyCssCode(cssCode) {
    return esbuild.transformSync(cssCode, {
        loader: 'css',
        minify: true,
        legalComments: 'none'
    }).code;
}

// 1.1 构建前依赖自检
function checkTailwindInstalled() {
    const pkgJsonPath = path.join(PATHS.root, 'node_modules', 'tailwindcss', 'package.json');
    try {
        return !!(require(pkgJsonPath).version);
    } catch {
        return false;
    }
}

// Tailwind 扫描 HTML、JS 及导入的样式；Watch 事件可能合并，不能只凭最后一个路径跳过编译。
async function compileTailwindCss() {
    logSection('1/4', '📦 编译 Tailwind CSS 样式表 (v4 CLI)');

    const cssStart = Date.now();
    let cliBin;
    try {
        const cliPkg = require.resolve('@tailwindcss/cli/package.json', { paths: [ROOT_DIR] });
        cliBin = path.resolve(path.dirname(cliPkg), 'dist', 'index.mjs');
    } catch (e) {
        throw new Error(`未能找到本地 @tailwindcss/cli 依赖包，请在项目根目录执行 npm ci --include=dev。\n(${e instanceof Error ? e.message : String(e)})`);
    }

    try {
        resetBuildMetrics();
        /** @type {string} */
        const cssContent = await new Promise((resolve, reject) => {
            const tool = execFile(process.execPath, [cliBin, '-i', PATHS.srcCss, '-m'], {
                cwd: ROOT_DIR, encoding: 'utf-8', timeout: 60000, killSignal: 'SIGKILL'
            }, (error, stdout, stderr) => {
                process.removeListener('exit', stop);
                if (error) reject(Object.assign(error, { stderr }));
                else resolve(stdout);
            });
            const stop = () => tool.kill('SIGKILL');
            process.once('exit', stop);
        });
        if (!cssContent || !cssContent.trim()) throw new Error('Tailwind 编译输出为空样式');
        const cssDuration = Date.now() - cssStart;
        const cssKb = (Buffer.byteLength(cssContent, 'utf-8') / 1024).toFixed(2);
        buildMetrics.stages.css = cssDuration;
        buildMetrics.sizes.cssKb = cssKb;
        logItem(`扫描 src/styles/main.css 与组件模板 完成，原子化 CSS 静态编译就绪 (${cssKb} KB, 耗时 ${cssDuration}ms)`);
        return cssContent;
    } catch (err) {
        const e = /** @type {{ stderr?: unknown, message?: string }} */ (err);
        const errMsg = e?.stderr ? String(e.stderr).trim() : (e?.message || String(err));
        throw new Error(`Tailwind CSS 编译失败: ${errMsg}`);
    }
}

/** @param {string} targetDir @param {boolean} extension */
function copyPublicAssets(targetDir, extension) {
    // 纯静态资产镜像同步 (public/ -> dist/，过滤系统与临时文件，采用 Copy-on-Write 克隆加速)
    if (fs.existsSync(PATHS.public)) {
        fs.cpSync(PATHS.public, targetDir, {
            recursive: true,
            mode: fs.constants.COPYFILE_FICLONE,
            filter: src => {
                if (path.basename(src).startsWith('.icon-sync-')) return false;
                if (fs.lstatSync(src).isSymbolicLink()) throw new Error(`静态资源不能是符号链接: ${src}`);
                return !src.endsWith('.DS_Store') && !src.endsWith('Thumbs.db');
            }
        });
        const iconCount = fs.existsSync(path.join(PATHS.public, 'icons')) ? fs.readdirSync(path.join(PATHS.public, 'icons')).filter(f => f.endsWith('.png')).length : 0;
        const wpCount = fs.existsSync(path.join(PATHS.public, 'wallpapers')) ? fs.readdirSync(path.join(PATHS.public, 'wallpapers')).length : 0;
        logItem(`已同步 public/ 静态资源 (包含 ${iconCount} 个本地图标, ${wpCount} 个壁纸)`);
    }

    /** @type {Record<string, string>} */
    const hashes = {};
    if (extension) return hashes;
    // 直接从暂存目录生成，确保指纹和发布字节一致。旧页面和导出的书签仍可访问原路径。
    for (const folder of ['icons', 'wallpapers']) {
        const directory = path.join(targetDir, folder);
        for (const name of fs.readdirSync(directory).sort()) {
            if (!/^[\w.-]+$/.test(name) || !name.endsWith(folder === 'icons' ? '.png' : '.avif')) continue;
            const source = path.join(directory, name);
            const hash = createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0, 24);
            const dest = path.join(targetDir, 'image-builds', hash, folder);
            fs.mkdirSync(dest, { recursive: true });
            fs.copyFileSync(source, path.join(dest, name), fs.constants.COPYFILE_FICLONE);
            hashes[`./${folder}/${name}`] = hash;
        }
    }
    return hashes;
}

// 3. 处理并复制 Service Worker 底座脚本与静态资产
/**
 * @param {string} targetDir
 * @param {{ extension: boolean, version: string, webHeader: string, hashes: Record<string, string> }} options
 */
function buildServiceWorkerAndAssets(targetDir, { extension, version, webHeader, hashes }) {
    logSection('4/4', extension ? '📑 生成扩展资源' : '📑 构建 Service Worker 与静态资产 (sw.js & assets)');
    const assetsStart = Date.now();
    
    // Service Worker
    if (!extension) {
        const source = fs.readFileSync(PATHS.sw, 'utf-8');
        const declaration = source.match(/const\s+CORE_CACHE\s*=\s*['"][^'"]+['"];/)?.[0];
        if (!declaration) throw new Error('Service Worker 缺少 CORE_CACHE 构建插槽');
        const versioned = replaceOnce(source, declaration, `const CORE_CACHE = '${version}';`);
        const wallpaper = source.match(/const DEFAULT_WALLPAPER = '([^']+)'/)?.[1];
        if (!wallpaper || !hashes[wallpaper]) throw new Error('缺少默认壁纸或 Service Worker 壁纸插槽');
        const swContent = replaceOnce(versioned, `'${wallpaper}'`, `'./image-builds/${hashes[wallpaper]}/${wallpaper.slice(2)}'`);
        const worker = esbuild.buildSync({
            stdin: { contents: swContent, resolveDir: ROOT_DIR, sourcefile: PATHS.sw },
            bundle: true, write: false, format: 'iife', minify: true, target: 'es2020', legalComments: 'none'
        }).outputFiles[0].text;
        fs.writeFileSync(path.join(targetDir, 'sw.js'), worker, 'utf-8');
        logItem(`Service Worker 缓存版本已更新并压缩: ${c.cyan}${version}${c.reset}`);
    }

    if (!extension) {
        const headers = path.join(targetDir, '_headers');
        const template = fs.readFileSync(headers, 'utf8');
        fs.writeFileSync(headers, replaceOnce(template, '{{WEB_CSP}}', webHeader), 'utf8');
    }

    fs.copyFileSync(PATHS.license, path.join(targetDir, 'LICENSE.txt'));

    buildMetrics.stages.assets = Date.now() - assetsStart;
}

// 两种构建共用编译选项；生产在编译时裁掉测试入口，测试脚本只由测试服务器持有。
/** @param {{ testMode?: boolean, extension?: boolean, version?: string, outfile?: string, uploads?: ReturnType<typeof readImageSearchUploads>, define?: Record<string, string> }} [options] */
function buildAppJavaScript({ testMode = false, extension = false, version = 'app-core-v' + Date.now(), outfile, uploads = readImageSearchUploads(), define = {} } = {}) {
    return esbuild.buildSync({
        entryPoints: [PATHS.srcMainJs],
        bundle: true,
        format: 'iife',
        minify: true,
        target: ['es2022'],
        charset: 'utf8',
        define: {
            __GLASS_IMAGE_SEARCH_UPLOADS__: JSON.stringify(uploads),
            'window.__GLASS_EXTENSION__': String(extension),
            __GLASS_SW_UPDATE_TIMEOUT__: '15000',
            ...(testMode ? {} : { 'window.__GLASS_TEST__': 'false' }),
            ...define
        },
        banner: { js: `window.__GLASS_BUILD_APP__="${version}";\n` },
        metafile: true,
        write: !!outfile,
        ...(outfile ? { outfile } : {})
    });
}

// 生成生产应用脚本。
/**
 * @param {string} targetDir
 * @param {{ extension: boolean, version: string, uploads: ReturnType<typeof readImageSearchUploads> }} options
 */
function processProductionAppJs(targetDir, { extension, version, uploads }) {
    const script = extension ? 'app.js' : appScriptPath(version);
    logSection('2/4', `⚡ 提取并压缩生产脚本 (${script})`);

    if (!fs.existsSync(PATHS.srcMainJs)) {
        throw new Error(`未能在 ${PATHS.srcMainJs} 中找到主入口模块`);
    }

    const jsStart = Date.now();
    try {
        const appJsFile = path.join(targetDir, script);
        const result = buildAppJavaScript({ outfile: appJsFile, extension, version, uploads });
        const jsDuration = Date.now() - jsStart;
        const [{ bytes: appJsBytes }] = Object.values(result.metafile.outputs);
        const appJsKb = (appJsBytes / 1024).toFixed(2);
        const moduleCount = Object.keys(result.metafile.inputs).length;
        buildMetrics.stages.js = jsDuration;
        buildMetrics.sizes.jsKb = appJsKb;
        buildMetrics.sizes.modules = moduleCount;
        logItem(`应用脚本编译完成 (${appJsKb} KB, ${moduleCount} 个模块, 耗时 ${jsDuration}ms)`);
    } catch (e) {
        throw new Error(`esbuild 打包 src/js/main.js 失败: ${e instanceof Error ? e.message : String(e)}`);
    }
}

// 每轮解析配置及其间接依赖，保持首屏注入与运行时配置一致。
/** @param {string} html */
function injectThemeConfig(html, themePath = path.join(PATHS.src, 'js', 'config', 'themes.js')) {
    return injectHeadConfig(html, {
        marker: '/* INJECT_THEME_CONFIG */',
        entryPath: themePath,
        globalName: '__headThemes',
        exports: ['APP_THEME_DARK', 'APP_THEME_LIGHT', 'PRESET_THEMES', 'PRESET_TINTS', 'PRESET_THEME_COLORS'],
        binding: `const { APP_THEME_DARK: THEME_DARK, APP_THEME_LIGHT: THEME_LIGHT,
            PRESET_THEMES, PRESET_TINTS, PRESET_THEME_COLORS } = __headThemes;`
    });
}

// 首屏共享配置（壁纸、引擎、天气图标）从单一模块注入，避免内联副本与运行时漂移。
/**
 * @param {string} html
 * @param {{ marker: string, entryPath: string, globalName: string, exports: string[], binding: string }} options
 */
function injectHeadConfig(html, { marker, entryPath, globalName, exports: exportNames, binding }) {
    const specifiers = exportNames.join(', ');
    const result = esbuild.buildSync({
        stdin: {
            contents: `import { ${specifiers} } from ${JSON.stringify('./' + path.basename(entryPath))}; ${globalName} = { ${specifiers} };`,
            resolveDir: path.dirname(entryPath)
        },
        bundle: true,
        write: false,
        format: 'iife',
        target: 'es2020',
        minify: true,
        charset: 'utf8'
    });
    const code = `var ${globalName};` + result.outputFiles[0].text + '\n' + binding;
    // 保护 HTML script 边界，同时保留字符串运行时值。
    return replaceOnce(html, marker, code.replace(/<\/script/gi, '<\\/script'));
}

/** @param {string} html */
function collectInlineScriptHashes(html) {
    /** @type {Set<string>} */
    const hashes = new Set();
    for (const [, attrs, content] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)) {
        // Nu 也检查 JSON-LD 的 CSP，按最终输出内容计算哈希。
        if (/\bsrc\s*=/i.test(attrs)) continue;
        hashes.add(`'sha256-${createHash('sha256').update(content, 'utf8').digest('base64')}'`);
    }
    return [...hashes];
}

// 5. 注入应用脚本、静态编译后的 Tailwind CSS 与 SVG 精灵。
/**
 * @param {string} compiledCss
 * @param {string} targetDir
 * @param {{ version: string, appVersion: string, extension: boolean, hashes: Record<string, string>, uploads: ReturnType<typeof readImageSearchUploads> }} options
 */
function processProductionHtml(compiledCss, targetDir, { version: buildVersion, appVersion, extension, uploads, hashes }) {
    logSection('3/4', '🔧 处理生产环境页面 (index.html)');
    const htmlStart = Date.now();
    let prodHtmlContent = fs.readFileSync(PATHS.srcIndexHtml, 'utf-8');
    prodHtmlContent = replaceOnce(prodHtmlContent, '/* INJECT_IMAGE_HASHES */ {}', JSON.stringify(hashes));
    prodHtmlContent = replaceOnce(prodHtmlContent, '<!-- INJECT_WEB_CSP -->', extension ? '' : '__GLASS_WEB_CSP__');
    const i18nBootstrap = esbuild.buildSync({
        stdin: { contents: `import { messages } from './src/js/config/locales/index.js'; import { initializeI18n } from './src/js/core/i18n.js'; initializeI18n(messages);`, resolveDir: ROOT_DIR },
        bundle: true, write: false, format: 'iife', target: 'es2020', minify: true, charset: 'utf8',
        define: {
            'window.__GLASS_EXTENSION__': String(Boolean(extension))
        }
    }).outputFiles[0].text;
    prodHtmlContent = injectHeadConfig(prodHtmlContent, {
        marker: '/* INJECT_BACKGROUNDS */',
        entryPath: path.join(PATHS.src, 'js', 'config', 'backgrounds.js'),
        globalName: '__headBackgrounds',
        exports: ['PRESET_BACKGROUNDS', 'WALLPAPER_KEYS', 'normalizeMaskOpacity'],
        binding: 'const { PRESET_BACKGROUNDS: backgrounds, WALLPAPER_KEYS, normalizeMaskOpacity } = __headBackgrounds;'
    });
    prodHtmlContent = injectHeadConfig(prodHtmlContent, {
        marker: '/* INJECT_ENGINE_ICONS */',
        entryPath: path.join(PATHS.src, 'js', 'config', 'engine-head.js'),
        globalName: '__headEngines',
        exports: ['ENGINE_SVGS', 'ENGINE_META', 'getDefaultEngine', 'PREFERRED_ENGINE_KEY', 'normalizeEngine'],
        binding: 'const { ENGINE_SVGS, ENGINE_META, getDefaultEngine, PREFERRED_ENGINE_KEY, normalizeEngine } = __headEngines;'
    });
    prodHtmlContent = injectHeadConfig(injectThemeConfig(prodHtmlContent), {
        marker: '/* INJECT_WEATHER_CAPSULE */',
        entryPath: path.join(PATHS.src, 'js', 'utils', 'weather-head.js'),
        globalName: '__headWeather',
        exports: ['renderCachedWeatherCapsule'],
        binding: 'const { renderCachedWeatherCapsule } = __headWeather;'
    });

    prodHtmlContent = injectDocumentShell(prodHtmlContent, {
        css: compiledCss,
        svg: fs.readFileSync(PATHS.srcSvg, 'utf-8'),
        version: buildVersion,
        extension,
        i18nBootstrap
    });

    // 品牌卡片版本号只由 package.json 提供。
    prodHtmlContent = replaceOnce(prodHtmlContent, '<!-- INJECT_APP_VERSION -->', `v${appVersion}`);

    // 5.1 对 HTML 中所有的 <style> 和 <script> 标签内容进行全面压缩
    /** @param {string} html */
    function minifyInlineStylesAndScripts(html) {
        // 压缩所有 <style> 块
        html = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (/** @type {string} */ match, /** @type {string} */ attrs, /** @type {string} */ content) => {
            const minified = minifyCssCode(content);
            return `<style${attrs}>${minified}</style>`;
        });

        // 压缩所有 <script> 块
        html = html.replace(/<script([^>]*)>([\s\S]*?)<\/script>/gi, (/** @type {string} */ match, /** @type {string} */ attrs, /** @type {string} */ content) => {
            if (/\bsrc\s*=/i.test(attrs) && !content.trim()) return match;
            if (/type=["']application\/ld\+json["']/i.test(attrs)) {
                try {
                    return `<script${attrs}>${JSON.stringify(JSON.parse(content))}</script>`;
                } catch {
                    return match;
                }
            }
            const minified = minifyJsCode(content).trimEnd();
            return `<script${attrs}>${minified}</script>`;
        });

        return html;
    }
    prodHtmlContent = minifyInlineStylesAndScripts(prodHtmlContent);

    // 压缩 HTML 注释与空白，保留 style / script 内容边界。
    /** @param {string} htmlStr */
    function minifyHtml(htmlStr) {
        const parts = htmlStr.split(/(<(style|script)\b[\s\S]*?<\/\2>)/i);
        const minified = parts.map((part, index) => {
            if (!part || index % 3 === 2) return '';
            if (/^<(?:style|script)\b/i.test(part)) return part;
            return part.replace(/<!--(?!\[if)[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim();
        }).join('');
        return minified.trim();
    }
    prodHtmlContent = minifyHtml(prodHtmlContent);
    const scriptHashes = extension ? [] : collectInlineScriptHashes(prodHtmlContent);
    const { webMeta, webHeader, extensionPolicy } = getContentSecurityPolicy(uploads, scriptHashes);
    if (!extension) {
        // CSP 必须先于所有脚本。旧版 Worker 只读前 256 字节，压缩后在策略前保留非执行指纹。
        prodHtmlContent = replaceOnce(prodHtmlContent, '__GLASS_WEB_CSP__',
            `<!--__GLASS_BUILD_HTML__="${buildVersion}"--><meta http-equiv="Content-Security-Policy" content="${webMeta}">`);
    }
    const htmlDuration = Date.now() - htmlStart;
    const htmlKb = (Buffer.byteLength(prodHtmlContent, 'utf-8') / 1024).toFixed(2);
    buildMetrics.stages.html = htmlDuration;
    buildMetrics.sizes.htmlKb = htmlKb;
    if (!extension) logItem(`生产环境 dist/index.html 零依赖压缩完成 (${htmlKb} KB, 耗时 ${htmlDuration}ms)`);

    // 🛡️ 构建断言（最终产物写盘前）：严禁残留任何 jsdelivr CDN 引用 ——
    // 生产 CSP 已剔除该域名，脚本或 CSP 白名单任一残留都会导致线上样式全挂且难以察觉，必须 fail build 阻断部署
    if (/jsdelivr/i.test(prodHtmlContent)) {
        throw new Error('构建断言失败: dist/index.html 最终产物中仍残留 jsdelivr CDN 引用，请检查 HTML 模板与构建注入内容');
    }

    // 🛡️ 构建断言（最终产物写盘前）：HTML 侧构建指纹必须存在且与 app.js 侧同源同版
    if (htmlFingerprint(Buffer.from(prodHtmlContent).subarray(0, BUILD_FINGERPRINT_PREFIX_BYTES).toString('utf8')) !== buildVersion) {
        throw new Error('构建断言失败: dist/index.html 开头缺少正确的构建指纹 (__GLASS_BUILD_HTML__)');
    }

    fs.writeFileSync(path.join(targetDir, 'index.html'), prodHtmlContent, 'utf-8');
    return { webHeader, extensionPolicy };
}

/** @param {string} itemPath @returns {number} */
function getPathByteSize(itemPath) {
    try {
        const stat = fs.statSync(itemPath);
        if (stat.isDirectory()) {
            return fs.readdirSync(itemPath).reduce((acc, child) => {
                return acc + getPathByteSize(path.join(itemPath, child));
            }, 0);
        }
        return stat.size;
    } catch {
        return 0;
    }
}

// 6. 打印构建成功产物清单与耗时汇总
/** @param {string} directory */
function describeDist(directory) {
    return fs.readdirSync(directory).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })).map(file => {
        const fullPath = path.join(directory, file);
        const stat = fs.statSync(fullPath);
        const isDir = stat.isDirectory();
        return { displayName: isDir ? `${file}/ (目录)` : file, size: isDir ? getPathByteSize(fullPath) : stat.size };
    });
}

/**
 * @param {number} startTime
 * @param {Array<{ displayName: string, size: number }>} items
 */
function printDistSummary(startTime, items) {
    const elapsed = Date.now() - startTime;
    console.log(`\n${c.gray}${HR_DOUBLE}${c.reset}`);
    console.log(`${c.green}${c.bold}✨ 生产打包成功！${c.reset}${c.dim} (总耗时: ${elapsed}ms)${c.reset}\n`);

    const { css, assets, js, html } = buildMetrics.stages;
    const { cssKb, jsKb, htmlKb, modules } = buildMetrics.sizes;
    console.log(`${c.cyan}⏱️  构建耗时与体积基线:${c.reset}`);
    console.log(`  阶段耗时: CSS ${css}ms · 资产同步 ${assets}ms · JS AST ${js}ms · HTML生成 ${html}ms`);
    console.log(`  核心体积: JS ${jsKb} KB (${modules} 个依赖模块) · CSS ${cssKb} KB (内联) · HTML ${htmlKb} KB\n`);

    console.log(`${c.cyan}📁 dist/ 构建产物清单:${c.reset}`);
    const maxNameLen = Math.max(...items.map(it => it.displayName.length), 20);

    items.forEach((item, index) => {
        const isLast = index === items.length - 1;
        const branch = isLast ? '└──' : '├──';
        const paddedName = item.displayName.padEnd(maxNameLen + 2, ' ');
        const paddedSize = `${(item.size / 1024).toFixed(2)} KB`.padStart(10, ' ');
        console.log(`  ${c.gray}${branch}${c.reset} ${c.bold}${paddedName}${c.reset}${c.cyan}${paddedSize}${c.reset}`);
    });

    const totalKbStr = (items.reduce((sum, item) => sum + item.size, 0) / 1024).toFixed(2) + ' KB';
    console.log(`\n  ${c.dim}总大小: ${totalKbStr} | 产物目录: dist/${c.reset}`);
    console.log(`\n${c.yellow}💡 部署提示:${c.reset} 部署时只需将 ${c.bold}dist/${c.reset} 文件夹下的内容上传至 GitHub Pages / Cloudflare Pages 即可！`);
    console.log(`${c.gray}${HR_DOUBLE}${c.reset}\n`);
}

/**
 * @param {string} targetDir
 * @param {string} compiledCss
 */
function executeBuild(targetDir, compiledCss, { extension = false } = {}) {
    const version = `app-core-v${Date.now()}-${randomBytes(8).toString('hex')}`;
    const { version: appVersion } = JSON.parse(fs.readFileSync(PATHS.pkgJson, 'utf-8'));
    const uploads = readImageSearchUploads();
    processProductionAppJs(targetDir, { extension, version, uploads });
    const hashes = copyPublicAssets(targetDir, extension);
    const { webHeader, extensionPolicy } = processProductionHtml(compiledCss, targetDir, { version, appVersion, extension, uploads, hashes });
    buildServiceWorkerAndAssets(targetDir, { extension, version, webHeader, hashes });
    return { version, appVersion, extensionPolicy, uploads };
}

/**
 * @param {string} targetDir
 * @param {string | null} previousDir
 */
function retainPreviousWebScript(targetDir, previousDir) {
    if (!previousDir) return;
    try {
        const html = fs.readFileSync(path.join(previousDir, 'index.html'), 'utf8');
        const previous = referencedWebBuild(html);
        if (!previous) return;
        const script = fs.readFileSync(path.join(previousDir, previous.asset), 'utf8');
        if (scriptFingerprint(script) === previous.version) {
            fs.writeFileSync(path.join(targetDir, previous.asset), script, 'utf8');
        }
    } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
    }
}

// 主构建入口流程
/** @param {{ testSnapshotDir?: string, snapshotOnlyDir?: string }} [options] */
async function main({ testSnapshotDir, snapshotOnlyDir } = {}) {
    const startTime = Date.now();

    console.log(`\n${c.cyan}${HR_DOUBLE}${c.reset}`);
    console.log(`${c.bold}${c.cyan}🚀 Glass Start — 生产环境构建打包 (Production Build)${c.reset}`);
    console.log(`${c.cyan}${HR_DOUBLE}${c.reset}`);

    if (!checkTailwindInstalled()) {
        console.error(`\n${c.yellow}❌ 未检测到 Tailwind CSS 依赖 (node_modules/tailwindcss)。${c.reset}`);
        console.error('');
        console.error('   请在项目根目录按锁文件安装依赖，包含开发依赖。');
        console.error(`       ${c.bold}npm ci --include=dev${c.reset}`);
        process.exit(1);
    }

    try {
        const compiledCss = await compileTailwindCss();
        /** @type {Array<{ displayName: string, size: number }>} */
        let items = [];
        if (snapshotOnlyDir) {
            const snapshotDist = path.join(snapshotOnlyDir, 'dist');
            fs.rmSync(snapshotDist, { recursive: true, force: true });
            fs.mkdirSync(snapshotDist, { recursive: true });
            const { version, uploads } = executeBuild(snapshotDist, compiledCss);
            buildAppJavaScript({ testMode: true, version, outfile: path.join(snapshotOnlyDir, 'app.test.js'), uploads });
            items = describeDist(snapshotDist);
        } else {
            publishWebBuild(PATHS.dist, /** @param {string} staging */ staging => {
                const { version, uploads } = executeBuild(staging, compiledCss);
                if (testSnapshotDir) {
                    fs.cpSync(staging, path.join(testSnapshotDir, 'dist'), {
                        recursive: true, mode: fs.constants.COPYFILE_FICLONE
                    });
                    buildAppJavaScript({ testMode: true, version, outfile: path.join(testSnapshotDir, 'app.test.js'), uploads });
                }
            }, (staging, previous) => {
                retainPreviousWebScript(staging, previous);
                items = describeDist(staging);
            });
        }
        printDistSummary(startTime, items);
    } catch (err) {
        console.error(`\n  ${c.yellow}❌ 构建失败:${c.reset}\n`, err instanceof Error ? err.message : err);
        process.exit(1);
    }
}

// 文件变化后重新构建并发布。
async function rebuild() {
    const startTime = Date.now();
    const compiledCss = await compileTailwindCss();
    const { version } = publishWebBuild(PATHS.dist, /** @param {string} staging */ staging => executeBuild(staging, compiledCss), retainPreviousWebScript);
    return { version, duration: Date.now() - startTime };
}

// 独立监听模式
function startWatch({ label = 'Watch', delay = 80 } = {}) {
    if (label === 'Watch') {
        console.log(`\n${c.yellow}👀 开启文件修改自动构建监听模式 (Watch Mode)...${c.reset}`);
        console.log(`   ${c.dim}正在监听 src/, public/, bookmarks.json, package.json, LICENSE, sw.js ...${c.reset}\n`);
    }
    return watchFiles([
        { path: PATHS.src, name: 'src/' },
        { path: PATHS.public, name: 'public/' },
        { path: PATHS.bookmarksJson, name: 'bookmarks.json' },
        { path: PATHS.pkgJson, name: 'package.json' },
        { path: PATHS.license, name: 'LICENSE' },
        { path: PATHS.sw, name: 'sw.js' }
    ], { rebuild, label, delay });
}

if (require.main === module) {
    const snapshotArg = process.argv.find(arg => arg.startsWith('--test-snapshot='));
    const snapshotOnlyArg = process.argv.find(arg => arg.startsWith('--snapshot-only='));
    ensureSignalHandlers();
    main({
        testSnapshotDir: snapshotArg?.slice('--test-snapshot='.length),
        snapshotOnlyDir: snapshotOnlyArg?.slice('--snapshot-only='.length)
    }).then(() => {
        if (process.argv.includes('--watch')) startWatch();
    });
}

module.exports = {
    main,
    startWatch,
    injectThemeConfig,
    buildAppJavaScript,
    executeBuild,
    compileTailwindCss,
    PATHS
};

