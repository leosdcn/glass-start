/**
 * 静态语法与格式检查 (scripts/lint.mjs)，DOM/CSS 通过开发依赖 Acorn/PostCSS 解析。
 * 1. 提取 src/index.html 内联脚本并校验语法
 * 2. 使用 Acorn / Node 校验核心脚本及 src/js 业务模块
 * 3. 校验 bookmarks.json、public/manifest.json 等 JSON 配置
 * 4. 静态检查输入字号、ARIA、CSS、DOM ID、书签及生命周期等工程约束
 */
import { readFileSync, writeFileSync, chmodSync, statSync, existsSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { parse as parseJs } from 'acorn';
import { inspectDOMSources } from './lint-dom.mjs';
import { inspectCSSSources } from './lint-css.mjs';
import { inspectI18n } from './lint-i18n.mjs';
import { getContentSecurityPolicy } from './content-security-policy.cjs';
import { validateIconPng } from './icon-png.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const isFixMode = process.argv.includes('--fix');
const cssDir = join(root, 'src', 'styles');
const cssFiles = readdirSync(cssDir).filter(file => file.endsWith('.css')).sort();

import { c, HR_DOUBLE, logSection, logItem } from './terminal.cjs';

/** @param {unknown} e */
const errMsg = e => e instanceof Error ? e.message : String(e);

/**
 * 深度遍历 Acorn AST 节点
 * @param {any} node
 * @param {(n: any) => void} visit
 */
function walkAst(node, visit) {
    if (!node || typeof node.type !== 'string') return;
    visit(node);
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const item of value) walkAst(item, visit);
        } else if (value && typeof value === 'object' && typeof value.type === 'string') {
            walkAst(value, visit);
        }
    }
}

/**
 * 从已解析的 dom.js AST 中提取 cacheDOM() 的 ID 清单
 * @param {any} ast
 * @returns {string[]}
 */
function extractCachedDomIds(ast) {
    /** @type {string[]} */
    let ids = [];
    walkAst(ast, node => {
        if (ids.length || node.type !== 'VariableDeclarator' || node.id?.name !== 'ids') return;
        const init = node.init;
        if (init?.type === 'CallExpression' && init.callee?.type === 'MemberExpression' &&
            init.callee.object?.type === 'Literal' && typeof init.callee.object.value === 'string') {
            ids = init.callee.object.value.trim().split(/\s+/);
        } else if (init?.type === 'Literal' && typeof init.value === 'string') {
            ids = init.value.trim().split(/\s+/);
        } else if (init?.type === 'ArrayExpression') {
            ids = init.elements
                .map((/** @type {any} */ el) => (el?.type === 'Literal' && typeof el.value === 'string' ? el.value : ''))
                .filter(Boolean);
        }
    });
    return ids;
}

/**
 * @param {string} content
 * @param {number} index
 */
function getLineCol(content, index) {
    const prefix = content.slice(0, index);
    const line = prefix.split('\n').length;
    const lastNewline = prefix.lastIndexOf('\n');
    const col = lastNewline === -1 ? index + 1 : index - lastNewline;
    return { line, col };
}

/** @param {number} bytes */
function formatSize(bytes) {
    if (bytes >= 1024) {
        return (bytes / 1024).toFixed(2) + ' KB';
    }
    return bytes + ' chars';
}

const startTime = Date.now();
let passCount = 0;
let failCount = 0;

console.log(`\n${c.cyan}${HR_DOUBLE}${c.reset}`);
console.log(`${c.bold}${c.cyan}🔍 Glass Start — 静态语法与格式检查 (Static Lint)${isFixMode ? ' [🔧 FIX MODE]' : ''}${c.reset}`);
console.log(`${c.cyan}${HR_DOUBLE}${c.reset}`);

// 缓存共用核心文件内容，供多项检查复用。
const htmlPath = join(root, 'src', 'index.html');
let indexHtml = readFileSync(htmlPath, 'utf-8');

/** 剥离 script/style/注释内容并保留换行偏移，供纯 HTML 静态扫描使用。
 * @param {string} html
 */
function stripNonHtmlMarkup(html) {
    return html.replace(/(<(script|style)\b[^>]*>[\s\S]*?<\/\2>|<!--[\s\S]*?-->)/gi,
        match => match.replace(/[^\n]/g, ' '));
}

// 🔧 --fix 自动修复模式：针对机械性规则就地自愈
if (isFixMode) {
    let fixCount = 0;
    const fixedHtml = indexHtml.split(/(<(script|style)\b[^>]*>[\s\S]*?<\/\2>|<!--[\s\S]*?-->)/gi)
        .map((part, index) => {
            if (!part || index % 3 !== 0) return part;
            // 1. 自动为缺少 type 的 <button> 补齐 type="button"
            let next = part.replace(/<button\b(?![^>]*\btype=)/gi, () => {
                fixCount++;
                return '<button type="button"';
            });
            // 2. 自动为缺少 ARIA 属性的 <svg> 补齐 aria-hidden="true"
            next = next.replace(/<svg\b(?![^>]*\b(aria-hidden|aria-label|role)=)/gi, () => {
                fixCount++;
                return '<svg aria-hidden="true"';
            });
            return next;
        }).join('');

    if (fixCount > 0) {
        const tempPath = `${htmlPath}.tmp-${process.pid}-${Date.now()}`;
        try {
            const mode = statSync(htmlPath).mode & 0o777;
            writeFileSync(tempPath, fixedHtml, { encoding: 'utf-8', flag: 'wx', mode, flush: true });
            chmodSync(tempPath, mode);
            renameSync(tempPath, htmlPath);
            indexHtml = fixedHtml;
            console.log(`  ${c.green}⚡ [Auto-Fix] 已自动修复 src/index.html 中 ${fixCount} 处机械性无障碍属性！${c.reset}`);
        } finally {
            if (existsSync(tempPath)) {
                try { rmSync(tempPath, { force: true }); } catch {}
            }
        }
    }
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
function getAllJsInDir(dir) {
    /** @type {string[]} */
    const results = [];
    if (!existsSync(dir)) return results;
    readdirSync(dir, { withFileTypes: true }).forEach(entry => {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) results.push(...getAllJsInDir(full));
        else if (entry.name.endsWith('.js')) results.push(full);
    });
    return results;
}
const allSrcJsFiles = getAllJsInDir(join(root, 'src', 'js'));
/** @type {Array<{ file: string, content: string, ast?: any }>} */
const srcJsSources = allSrcJsFiles.map(file => ({ file, content: readFileSync(file, 'utf-8') }));
// ---- 1. src/index.html 内联 <script> 语法校验 ----
logSection('1/4', '📄 校验 src/index.html 内联脚本语法');
const scripts = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
scripts.forEach((m, i) => {
    const fullTag = m[0];
    const code = m[1];
    let tagDesc = '';
    if (fullTag.includes('application/ld+json')) {
        tagDesc = ' (结构化数据 JSON-LD)';
    }
    const label = `内联 script #${i}${tagDesc} [${formatSize(code.length)}]`;
    try {
        if (fullTag.includes('application/ld+json')) {
            JSON.parse(code);
        } else {
            new vm.Script(code, { filename: `inline-${i}.js` });
        }
        passCount++;
        logItem(`${label} 语法通过`);
    } catch (e) {
        failCount++;
        logItem(`${label} 语法错误: ${errMsg(e)}`, 'error');
    }
});

// ---- 2. 核心 JS 脚本与 src/js 业务模块语法校验 (node --check) ----
logSection('2/4', '⚙️  校验核心 JavaScript 语法 (node --check)');

/** @type {Record<string, string>} */
const SCRIPT_DESCS = {
    'scripts/build.cjs': '打包构建脚本',
    'scripts/build-extension.cjs': '扩展打包脚本',
    'scripts/publish-build.cjs': '发布构建镜像脚本',
    'scripts/retain-deployed.cjs': '历史构建清理脚本',
    'scripts/html-template.cjs': '共享 HTML 模板处理',
    'scripts/server.cjs': '本地开发/预览服务',
    'scripts/terminal.cjs': '共享终端输出',
    'scripts/watch.cjs': '共享文件监听',
    'scripts/sync-icons.mjs': '书签图标同步工具',
    'scripts/validate-w3c.mjs': 'W3C 规范校验脚本',
    'scripts/capture-preview.mjs': '预览图捕获工具',
    'scripts/lint-dom.mjs': 'DOM 缓存 AST 分析器',
    'scripts/lint-css.mjs': 'CSS 规则 AST 分析器',
    'scripts/lint-i18n.mjs': '国际化语言包校验器',
    'scripts/lint.mjs': '静态规范总检查器',
    'scripts/chrome-flags.cjs': 'Chrome 启动参数配置',
    'scripts/cleanup-registry.cjs': '临时构建与沙箱清理',
    'scripts/content-security-policy.cjs': 'CSP 与扩展权限策略',
    'scripts/icon-png.mjs': 'PNG 图标头与尺寸校验',
    'scripts/mime-types.cjs': '本地服务 MIME 映射',
    'sw.js': 'Service Worker 底座'
};

const scriptFiles = readdirSync(join(root, 'scripts'))
    .filter(name => (name.endsWith('.cjs') || name.endsWith('.mjs')) && statSync(join(root, 'scripts', name)).isFile())
    .sort()
    .map(name => ({
        name: `scripts/${name}`,
        desc: SCRIPT_DESCS[`scripts/${name}`] || '工程辅助脚本'
    }));

const jsFiles = [
    { name: 'sw.js', desc: SCRIPT_DESCS['sw.js'] },
    ...scriptFiles
];

for (const item of jsFiles) {
    const fullPath = join(root, item.name);
    const label = `${item.name.padEnd(28, ' ')} (${item.desc})`;
    try {
        const code = readFileSync(fullPath, 'utf-8');
        if (item.name === 'sw.js' || item.name.endsWith('.mjs')) {
            parseJs(code, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
        } else {
            new vm.Script(code, { filename: item.name });
        }
        passCount++;
        logItem(`${label} 语法通过`);
    } catch (e) {
        failCount++;
        logItem(`${label} 语法错误:\n${errMsg(e)}`, 'error');
    }
}

// 语法校验生成的 AST 供 DOM 与多语言规则复用。
if (srcJsSources.length > 0) {
    const failures = [];
    for (const source of srcJsSources) {
        try {
            source.ast = parseJs(source.content, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
        } catch (err) {
            const parseErr = /** @type {{ loc?: { line: number, column: number } }} */ (err);
            const loc = parseErr?.loc ? `:${parseErr.loc.line}:${parseErr.loc.column}` : '';
            failures.push(`${relative(root, source.file)}${loc}:\n${errMsg(err)}`);
        }
    }
    const label = `src/js/            (${srcJsSources.length} 个 ESM 核心业务子模块)`;
    if (failures.length === 0) {
        passCount++;
        logItem(`${label} 语法全部通过`);
    } else {
        failCount++;
        logItem(`${label} 语法错误:\n${failures.join('\n')}`, 'error');
    }
}
const parsedJsSources = /** @type {Array<{ file: string, content: string, ast: any }>} */ (srcJsSources.filter(source => source.ast));

// ---- 3. 根目录 JSON 配置文件合法性校验 ----
logSection('3/4', '📦 校验 JSON 配置文件格式');
const jsonFiles = [
    { name: 'bookmarks.json', path: join(root, 'bookmarks.json'), desc: '书签与分类数据源' },
    { name: 'manifest.json', path: join(root, 'public', 'manifest.json'), desc: 'PWA Web 应用程序清单' },
    { name: 'ext/manifest', path: join(root, 'src', 'extension', 'manifest.json'), desc: 'Chrome 扩展清单规范' },
    { name: 'package.json', path: join(root, 'package.json'), desc: 'NPM 依赖与指令配置' }
].filter(f => {
    try { return statSync(f.path).isFile(); } catch { return false; }
});

for (const item of jsonFiles) {
    const label = `${item.name.padEnd(15, ' ')} (${item.desc})`;
    try {
        const content = readFileSync(item.path, 'utf-8');
        JSON.parse(content);
        passCount++;
        logItem(`${label} 格式合法`);
    } catch (e) {
        failCount++;
        logItem(`${label} 解析错误: ${errMsg(e)}`, 'error');
    }
}

// ---- 4. 架构规范守门检查 (版本来源 & iOS 16px 规范) ----
logSection('4/4', '🛡️  校验版本来源与移动端输入规范');

// 4.1 锁文件版本同步，HTML 只保留唯一构建插槽
try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf-8'));

    const expectedVersion = pkg.version;
    const lockVersion = lock.version;
    const lockPkgVersion = lock.packages?.['']?.version;

    // 单一真理源校验：package.json 与 package-lock.json 保持同步
    const isLockSynced = lockVersion === expectedVersion && lockPkgVersion === expectedVersion;

    const hasVersionSlot = indexHtml.split('<!-- INJECT_APP_VERSION -->').length === 2;

    if (expectedVersion && isLockSynced && hasVersionSlot) {
        passCount++;
        logItem(`版本号单一真理源 (v${expectedVersion}) 锁文件同步，HTML 由构建注入`);
    } else {
        failCount++;
        logItem(`版本号未对齐: pkg=${expectedVersion}, lock=${lockVersion}, lockPkg=${lockPkgVersion}, htmlSlot=${hasVersionSlot}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`版本号单一真理源检查异常: ${errMsg(e)}`, 'error');
}

// 4.2 移动端 iOS 16px 防放大输入框规范静态扫描
const cleanIndexHtml = stripNonHtmlMarkup(indexHtml);
try {
    const inputSources = [{ file: 'src/index.html', content: cleanIndexHtml }, ...srcJsSources];
    const textInputTypes = new Set(['text', 'search', 'url', 'email', 'tel', 'password']);
    const inputMatches = inputSources.flatMap(source => [...source.content.matchAll(/<input\b([^>]*)>/gi)]
        .filter(match => {
            const typeMatch = match[1].match(/\btype=["']([^"']+)["']/i);
            return !typeMatch || textInputTypes.has(typeMatch[1].toLowerCase());
        })
        .map(match => ({ match, ...source })));
    let allInputsCompliant = true;
    const nonCompliant = [];
    const mainCss = readFileSync(join(root, 'src', 'styles', 'main.css'), 'utf-8');
    const hasMouseDesktopGuard = /@custom-variant\s+mouse-desktop\s*\{\s*@media\s*\(min-width:\s*640px\)\s*and\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)\s*\{\s*@media\s+not\s+all\s+and\s*\(any-pointer:\s*coarse\)\s*\{\s*@slot;\s*\}\s*\}\s*\}/.test(mainCss);

    for (const { match, file, content } of inputMatches) {
        const tag = match[0];
        const has16pxPlus = /text-(base|lg|xl|2xl|3xl)/.test(tag);
        const classes = tag.match(/class=["']([^"']*)["']/)?.[1] || '';
        const smallerOverrides = [...classes.matchAll(/(?:^|\s)((?:[\w-]+:)*text-(?:xs|sm|2xs))(?=\s|$)/g)].map(match => match[1]);
        // 紧凑输入字号仅放行书签编辑器与壁纸直链，且必须受纯鼠标桌面媒体条件保护。
        const isBookmarkEditorInput = file === join(root, 'src', 'js', 'modules', 'bookmark-editor.js')
            && /(?:^|\s)edit-(?:name|url)(?=\s|$)/.test(classes);
        const isWallpaperUrlInput = file === 'src/index.html' && /\bid=["']urlBgInput["']/.test(tag);
        const hasSmallerOverride = smallerOverrides.some(token =>
            token !== 'mouse-desktop:text-xs' || !(isBookmarkEditorInput || isWallpaperUrlInput) || !hasMouseDesktopGuard);
        if (!has16pxPlus || hasSmallerOverride) {
            allInputsCompliant = false;
            const { line, col } = getLineCol(content, match.index);
            const idMatch = tag.match(/id=["']([^"']+)["']/);
            const idDesc = idMatch ? `#${idMatch[1]}` : tag.slice(0, 30);
            nonCompliant.push(`${file}:${line}:${col} (<input ${idDesc}> 触屏字号必须 >=16px；仅书签编辑器与壁纸直链允许 mouse-desktop:text-xs)`);
        }
    }

    if (allInputsCompliant && inputMatches.length > 0) {
        passCount++;
        logItem(`全站 ${inputMatches.length} 处文本输入框均符合 iOS >=16px 防自动放大规范`);
    } else {
        failCount++;
        logItem(`发现未适配 16px 的输入框:\n    ${nonCompliant.join('\n    ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`输入框规范扫描异常: ${errMsg(e)}`, 'error');
}

// 4.3 <button> 标签显式声明 type="button" 规范全量扫描
try {
    const buttonMatches = [...cleanIndexHtml.matchAll(/<button\b([^>]*)>/gi)];
    let allButtonsCompliant = true;
    const nonCompliantButtons = [];

    for (const match of buttonMatches) {
        const attrs = match[1];
        if (!/\btype=["'](button|submit|reset)["']/i.test(attrs)) {
            allButtonsCompliant = false;
            const { line, col } = getLineCol(indexHtml, match.index);
            const idMatch = attrs.match(/id=["']([^"']+)["']/i);
            const idDesc = idMatch ? `#${idMatch[1]}` : match[0].slice(0, 30);
            nonCompliantButtons.push(`src/index.html:${line}:${col} (<button ${idDesc}>)`);
        }
    }

    if (allButtonsCompliant && buttonMatches.length > 0) {
        passCount++;
        logItem(`src/index.html 的 ${buttonMatches.length} 处 <button> 均显式声明有效 type 属性`);
    } else {
        failCount++;
        logItem(`发现缺少显式 type 属性的按钮 (可运行 npm run lint:fix 自动修复):\n    ${nonCompliantButtons.join('\n    ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`按钮 type 属性规范扫描异常: ${errMsg(e)}`, 'error');
}

// 4.4 装饰性 <svg> 矢量图标 W3C WAI-ARIA (aria-hidden="true") 规范扫描
try {
    const svgMatches = [...cleanIndexHtml.matchAll(/<svg\b([^>]*)>/gi)];
    let allSvgsCompliant = true;
    const nonCompliantSvgs = [];

    for (const match of svgMatches) {
        const attrs = match[1];
        const hasA11y = /\baria-hidden=["']true["']/i.test(attrs) || /\baria-label=["'][^"']+["']/i.test(attrs) || /\brole=["']img["']/i.test(attrs);
        if (!hasA11y) {
            allSvgsCompliant = false;
            const { line, col } = getLineCol(indexHtml, match.index);
            const classMatch = attrs.match(/class=["']([^"']+)["']/i);
            const clsDesc = classMatch ? `.${classMatch[1].split(' ')[0]}` : match[0].slice(0, 30);
            nonCompliantSvgs.push(`src/index.html:${line}:${col} (<svg ${clsDesc}>)`);
        }
    }

    if (allSvgsCompliant && svgMatches.length > 0) {
        passCount++;
        logItem(`src/index.html 的 ${svgMatches.length} 处内嵌 <svg> 均声明 aria-hidden、aria-label 或 role="img"`);
    } else {
        failCount++;
        logItem(`发现缺少无障碍属性的 SVG: ${nonCompliantSvgs.join(', ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`SVG 无障碍规范扫描异常: ${errMsg(e)}`, 'error');
}

// 4.5 CSS !important 门禁：按语法树查找减弱动效祖先，保留文件及行列位置。
let cssInspection;
try {
    /** @type {Array<{ file: string, content: string, lineOffset?: number, columnOffset?: number }>} */
    const sources = cssFiles.map(file => join(cssDir, file)).filter(file => existsSync(file))
        .map(file => ({ file: relative(root, file), content: readFileSync(file, 'utf-8') }));
    const styleBlocks = [...indexHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
    for (const block of styleBlocks) {
        const start = block.index + block[0].indexOf('>') + 1;
        const { line, col } = getLineCol(indexHtml, start);
        sources.push({ file: 'src/index.html', content: block[1], lineOffset: line - 1, columnOffset: col - 1 });
    }
    cssInspection = inspectCSSSources(sources);
    const violations = cssInspection.importantViolations;
    if (violations.length === 0) {
        passCount++;
        logItem('CSS !important 校验通过，仅放行减弱动效媒体查询中的声明');
    } else {
        failCount++;
        logItem(`发现 ${violations.length} 处白名单外 !important:\n    ${violations.slice(0, 5).join('\n    ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`CSS !important 规范扫描异常: ${errMsg(e)}`, 'error');
}

// 4.5.1 同一声明块内，-webkit-backdrop-filter 须在标准属性之前。
try {
    if (!cssInspection) throw new Error('CSS 语法分析未完成');
    const invalidPrefixErrors = cssInspection.prefixViolations;
    if (invalidPrefixErrors.length === 0) {
        passCount++;
        logItem(`毛玻璃属性前缀顺序检查通过（-webkit- 前缀位于对应标准属性之前）`);
    } else {
        failCount++;
        logItem(`CSS 前缀层叠顺序异常 (${invalidPrefixErrors.length} 处):\n    ${invalidPrefixErrors.join('\n    ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`CSS 前缀层叠顺序扫描异常: ${errMsg(e)}`, 'error');
}

// 4.5.2 卡片与交互元素 :hover 必须声明 body:not(.tab-blurred) 前缀防切屏状态卡死
try {
    if (!cssInspection) throw new Error('CSS 语法分析未完成');
    const hoverErrors = cssInspection.hoverViolations;
    if (hoverErrors.length === 0) {
        passCount++;
        logItem('卡片与交互元素 :hover 规则均声明 body:not(.tab-blurred) 前缀');
    } else {
        failCount++;
        logItem(`CSS :hover 前缀规范异常 (${hoverErrors.length} 处):\n    ${hoverErrors.join('\n    ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`CSS :hover 前缀规范扫描异常: ${errMsg(e)}`, 'error');
}

// 4.6 DOM ID 唯一性与 cacheDOM() 引用健康门禁
/** @type {ReturnType<typeof inspectDOMSources> | undefined} */
let domInspection;
try {
    const inspection = inspectDOMSources(parsedJsSources,
        join(root, 'src', 'js', 'core', 'overlay-stack.js'), readFileSync(join(root, 'src', 'js', 'types.d.ts'), 'utf-8'));
    domInspection = inspection;
    const bodyMatch = indexHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    const bodyHtml = bodyMatch ? bodyMatch[1] : indexHtml;
    const noScriptBody = bodyHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    const spriteSvgPath = join(root, 'src', 'svg', 'sprite.svg');
    const spriteSvg = existsSync(spriteSvgPath) ? readFileSync(spriteSvgPath, 'utf-8') : '';
    const idMatches = [...(noScriptBody + '\n' + spriteSvg).matchAll(/\bid=["']([^"']+)["']/gi)];
    
    const idCounts = new Map();
    const duplicateIds = [];
    const domIdSet = new Set();

    for (const match of idMatches) {
        const id = match[1];
        domIdSet.add(id);
        const count = (idCounts.get(id) || 0) + 1;
        idCounts.set(id, count);
        if (count === 2) {
            duplicateIds.push(id);
        }
    }

    const domJsPath = join(root, 'src', 'js', 'state', 'dom.js');
    const domJsSource = parsedJsSources.find(source => source.file === domJsPath);
    const cachedIds = domJsSource ? extractCachedDomIds(domJsSource.ast) : [];
    const missingCachedIds = cachedIds.filter(id => !domIdSet.has(id));
    const uncachedIds = [...inspection.cachedReferences].filter(id => !cachedIds.includes(id));
    const untypedIds = [...inspection.cachedReferences].filter(id => !inspection.typedIds.has(id));

    if (duplicateIds.length === 0 && missingCachedIds.length === 0 && uncachedIds.length === 0 && untypedIds.length === 0 && domIdSet.size > 0) {
        passCount++;
        logItem(`src/index.html 的 ${domIdSet.size} 个 DOM ID 无重复，cacheDOM() 的 ${cachedIds.length} 个映射均指向现有节点`);
    } else {
        failCount++;
        const errors = [];
        if (duplicateIds.length > 0) errors.push(`重复 ID: ${duplicateIds.join(', ')}`);
        if (missingCachedIds.length > 0) errors.push(`cacheDOM 丢失引用 ID: ${missingCachedIds.join(', ')}`);
        if (uncachedIds.length > 0) errors.push(`dom 访问的 ID 未注册缓存: ${uncachedIds.join(', ')}`);
        if (untypedIds.length > 0) errors.push(`dom 访问的 ID 未声明 DOMCache 类型: ${untypedIds.join(', ')}`);
        logItem(`DOM ID 校验失败: ${errors.join(' | ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`DOM ID 唯一性与引用检查异常: ${errMsg(e)}`, 'error');
}

// 4.7 书签 Schema 结构、本地图标物理就绪、HTTPS 协议安全与 desc 排版规范门禁
try {
    const rawBookmarks = readFileSync(join(root, 'bookmarks.json'), 'utf-8');
    const data = JSON.parse(rawBookmarks);
    let totalBookmarks = 0;
    /** @type {string[]} */
    const errors = [];
    /** @type {Map<string, NodeJS.ErrnoException | Error | null>} */
    const iconChecks = new Map();

    /**
     * @param {{ name?: string, url?: string, icon?: string, desc?: string }} bm
     * @param {string} prefix
     */
    function checkBookmarkItem(bm, prefix) {
        totalBookmarks++;
        if (!bm.name || typeof bm.name !== 'string') errors.push(`${prefix} 缺少有效 name`);
        if (!bm.url || !bm.url.startsWith('https://')) errors.push(`${prefix} URL 必须以 https:// 开头 (当前: ${bm.url})`);
        
        // 本地图标格式与物理磁盘存在性硬性门禁
        if (!bm.icon || typeof bm.icon !== 'string') {
            errors.push(`${prefix} 缺少有效 icon`);
        } else if (!bm.icon.startsWith('./icons/') || !bm.icon.endsWith('.png')) {
            errors.push(`${prefix} 图标路径必须采用规范的本地相对路径 "./icons/{domain}.png" (当前: "${bm.icon}")，请运行 "npm run sync:icons" 自动同步！`);
        } else {
            const iconFileName = bm.icon.replace(/^\.\/icons\//, '');
            const iconPath = join(root, 'public', 'icons', iconFileName);
            if (!iconChecks.has(iconPath)) {
                try {
                    validateIconPng(iconPath);
                    iconChecks.set(iconPath, null);
                } catch (readErr) {
                    iconChecks.set(iconPath, readErr instanceof Error ? readErr : new Error(String(readErr)));
                }
            }
            const error = iconChecks.get(iconPath);
            const code = error && 'code' in error ? error.code : undefined;
            if (code === 'ENOENT' || code === 'ENOTDIR') {
                errors.push(`${prefix} 本地图标物理文件缺失: "public/icons/${iconFileName}"，请运行 "npm run sync:icons" 自动下载转写！`);
            } else if (error) {
                errors.push(`${prefix} 本地图标 "${iconFileName}" 校验失败: ${error.message}`);
            }
        }
    }

    if (Array.isArray(data.bookmarks)) {
        data.bookmarks.forEach(/** @param {any} bm @param {number} i */ (bm, i) => {
            checkBookmarkItem(bm, `常用书签 [${bm.name || '#' + i}]`);
        });
    } else {
        errors.push('缺少顶层 bookmarks 数组');
    }

    if (Array.isArray(data.categories)) {
        const catNameSet = new Set();
        data.categories.forEach(/** @param {any} cat @param {number} catIdx */ (cat, catIdx) => {
            if (!cat.name) errors.push(`分类 #${catIdx} 缺少 name`);
            if (catNameSet.has(cat.name)) errors.push(`分类名重复: ${cat.name}`);
            catNameSet.add(cat.name);

            if (Array.isArray(cat.bookmarks)) {
                cat.bookmarks.forEach(/** @param {any} bm @param {number} bmIdx */ (bm, bmIdx) => {
                    const prefix = `[${cat.name}] ${bm.name || '#' + bmIdx}`;
                    checkBookmarkItem(bm, prefix);
                    if (!bm.desc || typeof bm.desc !== 'string' || bm.desc.trim().length === 0) {
                        errors.push(`${prefix} 缺少有效 desc 简介`);
                    } else {
                        const hasAlpha = /[a-zA-Z0-9]/.test(bm.desc);
                        const maxLen = hasAlpha ? 16 : 12;
                        if (bm.desc.length > maxLen) {
                            const typeDesc = hasAlpha ? '中英混排上限16字符' : '纯中文上限12字符';
                            const excess = bm.desc.length - maxLen;
                            errors.push(`bookmarks.json [${cat.name} ➔ ${bm.name}]: desc 溢出 ${excess} 字符 (当前 ${bm.desc.length}/${maxLen} 字符, ${typeDesc}): "${bm.desc}"`);
                        }
                    }
                });
            } else {
                errors.push(`分类 [${cat.name}] 缺少 bookmarks 数组`);
            }
        });
    } else {
        errors.push('缺少顶层 categories 数组');
    }

    if (errors.length === 0) {
        passCount++;
        logItem(`${totalBookmarks} 个预设书签字段、本地 PNG 文件头与方形尺寸、HTTPS 前缀及简介长度检查通过`);
    } else {
        failCount++;
        logItem(`书签 Schema 与本地图标校验失败 (${errors.length} 处):\n    ${errors.slice(0, 5).join('\n    ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`书签 Schema 规范检查异常: ${errMsg(e)}`, 'error');
}

// 切屏恢复、双通道唤醒和动画清理由 lifecycle.test.mjs 验证实际行为。

// 4.12 🚫 严禁滥加全局字体抗锯齿属性（-webkit-font-smoothing / -moz-osx-font-smoothing）
try {
    if (!cssInspection) throw new Error('CSS 语法分析未完成');
    const fontSmoothingErrors = cssInspection.fontSmoothingViolations;
    if (fontSmoothingErrors.length === 0) {
        passCount++;
        logItem(`全站字体排版纯净合规（严禁人为添加 -webkit-font-smoothing 降级抗锯齿）`);
    } else {
        failCount++;
        logItem(`检测到非法 font-smoothing 属性 (${fontSmoothingErrors.length} 处):\n    ${fontSmoothingErrors.join('\n    ')}`, 'error');
    }
} catch (e) {
    failCount++;
    logItem(`字体抗锯齿门禁扫描异常: ${errMsg(e)}`, 'error');
}

// 仅检查静态可识别的受管理弹窗；普通元素可独立修改 hidden/display。
try {
    if (!domInspection) throw new Error('DOM 语法分析未完成');
    const violations = domInspection.visibilityViolations;
    if (violations.length) throw new Error(violations.map(file => file.slice(root.length + 1)).join(', '));
    passCount++;
    logItem('受管理弹窗的显示生命周期由 OverlayStack 持有，普通元素可独立使用 hidden/display');
} catch (e) {
    failCount++;
    logItem(`弹窗显示生命周期门禁失败: ${errMsg(e)}`, 'error');
}

// 首屏共享配置单一真理源：模块长度/键集合/本地资源/构建插槽必须一致。
try {
    /** @param {string} relativePath */
    const loadConfig = relativePath => import(pathToFileURL(join(root, relativePath)).href);
    const [
        { PRESET_BACKGROUNDS },
        { PRESET_THEMES, PRESET_TINTS, PRESET_THEME_COLORS },
        { ENGINE_META },
        { ENGINE_SVGS },
        { WEATHER_EMOJI_MAP }
    ] = await Promise.all([
        loadConfig('src/js/config/backgrounds.js'),
        loadConfig('src/js/config/themes.js'),
        loadConfig('src/js/config/engines.js'),
        loadConfig('src/js/config/engine-icons.js'),
        loadConfig('src/js/config/weather-icons.js')
    ]);
    const errors = [];
    if (PRESET_BACKGROUNDS.length !== PRESET_THEMES.length) {
        errors.push(`壁纸 ${PRESET_BACKGROUNDS.length} 张 vs 主题 ${PRESET_THEMES.length} 个`);
    }
    if (PRESET_BACKGROUNDS.length !== PRESET_TINTS.length) {
        errors.push(`壁纸 ${PRESET_BACKGROUNDS.length} 张 vs 色调 ${PRESET_TINTS.length} 个`);
    }
    if (PRESET_BACKGROUNDS.length !== PRESET_THEME_COLORS.length) {
        errors.push(`壁纸 ${PRESET_BACKGROUNDS.length} 张 vs 外壳色 ${PRESET_THEME_COLORS.length} 个`);
    }
    const engineMetaKeys = Object.keys(ENGINE_META).sort();
    const engineSvgKeys = Object.keys(ENGINE_SVGS).sort();
    if (engineMetaKeys.join(',') !== engineSvgKeys.join(',')) {
        errors.push(`引擎元数据键 [${engineMetaKeys.join(',')}] vs 图标键 [${engineSvgKeys.join(',')}]`);
    }
    for (const [key, meta] of Object.entries(ENGINE_META)) {
        if (!meta.name || !/^https:\/\//.test(meta.url || '')) errors.push(`引擎 ${key} 缺少名称或 HTTPS 地址`);
        if (!ENGINE_SVGS[key]?.includes('<svg')) errors.push(`引擎 ${key} 缺少 SVG 图标`);
    }
    for (const [emoji, rel] of Object.entries(WEATHER_EMOJI_MAP)) {
        if (!/^\.\/icons\/emoji\/[a-z0-9_-]+\.svg$/i.test(rel)) {
            errors.push(`天气图标 ${emoji} 路径非法: ${rel}`);
        } else if (!existsSync(join(root, 'public', rel.slice(2)))) {
            errors.push(`天气图标 ${emoji} 文件缺失: ${rel}`);
        }
    }
    for (const bg of PRESET_BACKGROUNDS) {
        if (!/^\.\/wallpapers\/[a-z0-9-]+\.avif$/i.test(bg)) {
            errors.push(`壁纸路径非法: ${bg}`);
        } else if (!existsSync(join(root, 'public', bg.slice(2)))) {
            errors.push(`壁纸文件缺失: ${bg}`);
        }
    }
    const requiredBuildMarkers = [
        '<!-- INJECT_I18N_HEAD -->',
        '<!-- INJECT_APP_HEAD -->',
        '/* INJECT_BACKGROUNDS */',
        '/* INJECT_THEME_CONFIG */',
        '/* INJECT_ENGINE_ICONS */',
        '<!-- INJECT_SVG_SPRITE -->',
        '/* INJECT_WEATHER_CAPSULE */',
        '<!-- INJECT_WEB_CSP -->',
        '<!-- INJECT_APP_VERSION -->',
        '<!-- BUILD_STYLES_START -->',
        '<!-- BUILD_STYLES_END -->',
        '<!-- BUILD_APP_ENTRY_START -->',
        '<!-- BUILD_APP_ENTRY_END -->'
    ];
    for (const marker of requiredBuildMarkers) {
        const count = indexHtml.split(marker).length - 1;
        if (count !== 1) errors.push(`构建插槽/区域标记 ${marker} 出现 ${count} 次（必须且仅能出现 1 次）`);
    }
    if (/const\s+backgrounds\s*=\s*\[/.test(indexHtml)) errors.push('index.html 仍内联壁纸数组');
    if (/const\s+ENGINE_SVGS\s*=\s*\{|id="engineIcon"[^>]*>\s*<svg\b/.test(indexHtml)) {
        errors.push('index.html 仍内联引擎图标');
    }
    if (/const\s+m\s*=\s*\{\s*'☀️'/.test(indexHtml)) errors.push('index.html 仍内联天气图标');
    if (errors.length) throw new Error(errors.join(' | '));
    passCount++;
    logItem(`首屏共享配置单一真理源：${PRESET_BACKGROUNDS.length} 张壁纸、${engineMetaKeys.length} 个引擎、${Object.keys(WEATHER_EMOJI_MAP).length} 个天气图标，注入插槽与本地资源一致`);
} catch (e) {
    failCount++;
    logItem(`首屏共享配置一致性检查失败: ${errMsg(e)}`, 'error');
}

try {
    const summary = await inspectI18n(root, parsedJsSources, indexHtml);
    passCount++;
    logItem(`多语言键、参数及内置内容：${summary}`);
} catch (e) {
    failCount++;
    logItem(`多语言校验失败: ${errMsg(e)}`, 'error');
}

// Chrome 扩展 Manifest 权限与业务代码网络请求接口一致性检查
try {
    const extManifest = getContentSecurityPolicy().extensionPolicy;

    // 1. 从 host_permissions 提取域名
    const hostPermDomains = (extManifest.host_permissions || [])
        .map(pattern => {
            const m = pattern.match(/^https:\/\/([^/*]+)\/\*$/);
            return m ? m[1] : null;
        })
        .filter(Boolean)
        .sort();

    // 2. 从 content_security_policy.extension_pages 的 connect-src 提取外部 HTTPS 域名
    const csp = extManifest.content_security_policy?.extension_pages || '';
    const connectSrcMatch = csp.match(/connect-src\s+([^;]+)/);
    const connectSrcDomains = connectSrcMatch
        ? [...connectSrcMatch[1].matchAll(/https:\/\/([a-zA-Z0-9.-]+\.[a-z]{2,})/g)]
            .map(m => m[1])
            .sort()
        : [];

    // 3. 从业务与核心模块的 AST 字符串字面量/模板片段提取调用的外部 API 域名（跳过注释）
    const netSources = parsedJsSources.filter(({ file }) =>
        file.startsWith(join(root, 'src', 'js', 'modules') + sep) || file.startsWith(join(root, 'src', 'js', 'core') + sep));
    const codeApiDomains = new Set();
    for (const { ast } of netSources) {
        walkAst(ast, node => {
            const text = node.type === 'Literal' && typeof node.value === 'string'
                ? node.value
                : node.type === 'TemplateElement' ? node.value.raw : '';
            if (!text) return;
            for (const m of text.matchAll(/https:\/\/([a-zA-Z0-9.-]+\.[a-z]{2,})(?:[/?'"`$]|$)/g)) {
                const domain = m[1];
                if (domain === 'open-meteo.com') continue; // 排除外部文档/许可说明链接
                codeApiDomains.add(domain);
            }
            if (text.includes('.wikipedia.org')) {
                codeApiDomains.add('en.wikipedia.org');
                codeApiDomains.add('zh.wikipedia.org');
            }
        });
    }
    const sortedCodeDomains = Array.from(codeApiDomains).sort();

    const permErrors = [];
    for (const domain of sortedCodeDomains) {
        if (!hostPermDomains.includes(domain)) {
            permErrors.push(`API 域名 ${domain} 缺失 host_permissions 授权`);
        }
        if (!connectSrcDomains.includes(domain)) {
            permErrors.push(`API 域名 ${domain} 缺失 CSP connect-src 白名单`);
        }
    }
    for (const domain of hostPermDomains) {
        if (domain && !connectSrcDomains.includes(domain)) {
            permErrors.push(`host_permissions 包含 ${domain} 但 connect-src 遗漏`);
        }
    }
    for (const domain of connectSrcDomains) {
        if (!hostPermDomains.includes(domain)) {
            permErrors.push(`connect-src 包含 ${domain} 但 host_permissions 遗漏`);
        }
    }

    if (permErrors.length > 0) {
        throw new Error(permErrors.join(' | '));
    }

    passCount++;
    logItem(`Chrome 扩展 Manifest 已覆盖静态提取的 ${sortedCodeDomains.length} 个 API 域名，host_permissions 与 connect-src 域名集合一致`);
} catch (e) {
    failCount++;
    logItem(`Chrome 扩展权限一致性检查失败: ${errMsg(e)}`, 'error');
}

const elapsed = Date.now() - startTime;
console.log(`\n${c.gray}${HR_DOUBLE}${c.reset}`);
if (failCount === 0) {
    console.log(`${c.green}${c.bold}✨ 全部 ${passCount} 项静态语法与规范检查通过！${c.reset}${c.dim} (耗时: ${elapsed}ms)${c.reset}`);
} else {
    console.log(`${c.red}${c.bold}❌ 检测到 ${failCount} 项检查失败 (共 ${passCount + failCount} 项)！${c.reset}${c.dim} (耗时: ${elapsed}ms)${c.reset}`);
}
console.log(`${c.gray}${HR_DOUBLE}${c.reset}\n`);

process.exit(failCount ? 1 : 0);
