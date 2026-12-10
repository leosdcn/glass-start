/**
 * 静态语法与格式检查入口 (scripts/lint.mjs)
 * 子检查器位于 scripts/lint/：ast / dom / css / i18n / html / bookmarks / manifest。
 */
import { readFileSync, statSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { parse as parseJs } from 'acorn';
import { c, HR_DOUBLE, logSection, logItem } from './terminal.cjs';
import { collectFiles, getLineCol } from './lint/ast.mjs';
import { inspectDomIntegrity } from './lint/dom.mjs';
import { inspectCSSSources } from './lint/css.mjs';
import { inspectI18n } from './lint/i18n.mjs';
import {
    applyHtmlAutoFixes,
    inspectButtonTypes,
    inspectHtmlInputs,
    inspectSharedHeadConfig,
    inspectSvgAria,
    stripNonHtmlMarkup
} from './lint/html.mjs';
import { inspectBookmarksData } from './lint/bookmarks.mjs';
import { inspectDocLinks, inspectReportIndex } from './lint/docs.mjs';
import { inspectExtensionManifestPermissions } from './lint/manifest.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const isFixMode = process.argv.includes('--fix');
const cssDir = join(root, 'src', 'styles');
const cssFiles = readdirSync(cssDir).filter(file => file.endsWith('.css')).sort();

/** @param {unknown} e */
const errMsg = e => e instanceof Error ? e.message : String(e);

/** @param {number} bytes */
function formatSize(bytes) {
    return bytes >= 1024 ? (bytes / 1024).toFixed(2) + ' KB' : bytes + ' chars';
}

const startTime = Date.now();
let passCount = 0;
let failCount = 0;

/** @param {string} label @param {() => void} fn */
function runCheck(label, fn) {
    try {
        fn();
    } catch (e) {
        failCount++;
        logItem(`${label}: ${errMsg(e)}`, 'error');
    }
}

console.log(`\n${c.cyan}${HR_DOUBLE}${c.reset}`);
console.log(`${c.bold}${c.cyan}🔍 Glass Start — 静态语法与格式检查 (Static Lint)${isFixMode ? ' [🔧 FIX MODE]' : ''}${c.reset}`);
console.log(`${c.cyan}${HR_DOUBLE}${c.reset}`);

const htmlPath = join(root, 'src', 'index.html');
let indexHtml = readFileSync(htmlPath, 'utf-8');

if (isFixMode) {
    const fixed = applyHtmlAutoFixes(htmlPath, indexHtml);
    if (fixed.fixCount > 0) {
        indexHtml = fixed.indexHtml;
        console.log(`  ${c.green}⚡ [Auto-Fix] 已自动修复 src/index.html 中 ${fixed.fixCount} 处机械性无障碍属性！${c.reset}`);
    }
}

const allSrcJsFiles = collectFiles(join(root, 'src', 'js'), name => name.endsWith('.js'));
/** @type {Array<{ file: string, content: string, ast?: any }>} */
const srcJsSources = allSrcJsFiles.map(file => ({ file, content: readFileSync(file, 'utf-8') }));

// ---- 1. src/index.html 内联 <script> 语法校验 ----
logSection('1/4', '📄 校验 src/index.html 内联脚本语法');
const inlineScripts = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
inlineScripts.forEach((m, i) => {
    const fullTag = m[0];
    const code = m[1];
    const tagDesc = fullTag.includes('application/ld+json') ? ' (结构化数据 JSON-LD)' : '';
    const label = `内联 script #${i}${tagDesc} [${formatSize(code.length)}]`;
    try {
        if (fullTag.includes('application/ld+json')) JSON.parse(code);
        else new vm.Script(code, { filename: `inline-${i}.js` });
        passCount++;
        logItem(`${label} 语法通过`);
    } catch (e) {
        failCount++;
        logItem(`${label} 语法错误: ${errMsg(e)}`, 'error');
    }
});

// ---- 2. 核心 JS 脚本与 src/js 业务模块语法校验 ----
logSection('2/4', '⚙️  校验核心 JavaScript 语法 (node --check)');
const scriptFiles = collectFiles(join(root, 'scripts'), name => name.endsWith('.cjs') || name.endsWith('.mjs'))
    .map(file => relative(root, file).replaceAll('\\', '/'));

for (const name of ['sw.js', ...scriptFiles]) {
    const fullPath = join(root, name);
    try {
        const code = readFileSync(fullPath, 'utf-8');
        if (name === 'sw.js' || name.endsWith('.mjs')) {
            parseJs(code, { ecmaVersion: 'latest', sourceType: 'module', locations: true });
        } else {
            new vm.Script(code, { filename: name });
        }
        passCount++;
        logItem(`${name.padEnd(32, ' ')} 语法通过`);
    } catch (e) {
        failCount++;
        logItem(`${name.padEnd(32, ' ')} 语法错误:\n${errMsg(e)}`, 'error');
    }
}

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
    const label = `src/js/ (${srcJsSources.length} 个 ESM 核心业务子模块)`;
    if (failures.length === 0) {
        passCount++;
        logItem(`${label} 语法全部通过`);
    } else {
        failCount++;
        logItem(`${label} 语法错误:\n${failures.join('\n')}`, 'error');
    }
}
const parsedJsSources = /** @type {Array<{ file: string, content: string, ast: any }>} */ (srcJsSources.filter(source => source.ast));

// ---- 3. 配置文件 JSON 合法性校验 ----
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
        JSON.parse(readFileSync(item.path, 'utf-8'));
        passCount++;
        logItem(`${label} 格式合法`);
    } catch (e) {
        failCount++;
        logItem(`${label} 解析错误: ${errMsg(e)}`, 'error');
    }
}

// ---- 4. 架构规范、样式、无障碍与配置一致性检查 ----
logSection('4/4', '🛡️  校验架构规范、样式、无障碍与配置一致性');

runCheck('版本号单一真理源检查异常', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'));
    const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf-8'));
    const expectedVersion = pkg.version;
    const isLockSynced = lock.version === expectedVersion && lock.packages?.['']?.version === expectedVersion;
    const hasVersionSlot = indexHtml.split('<!-- INJECT_APP_VERSION -->').length === 2;
    if (expectedVersion && isLockSynced && hasVersionSlot) {
        passCount++;
        logItem(`版本号单一真理源 (v${expectedVersion}) 锁文件同步，HTML 由构建注入`);
    } else {
        failCount++;
        logItem(`版本号未对齐: pkg=${expectedVersion}, lock=${lock.version}, lockPkg=${lock.packages?.['']?.version}, htmlSlot=${hasVersionSlot}`, 'error');
    }
});

runCheck('文档相对链接检查异常', () => {
    const { checked, files, failures } = inspectDocLinks(root);
    if (failures.length === 0) {
        passCount++;
        logItem(`文档链接完整：${files.length} 份文档的 ${checked} 处本地链接均可解析`);
    } else {
        failCount++;
        const detail = failures.slice(0, 8).map(item => `${item.file}:${item.line} → ${item.target}`).join('\n    ');
        logItem(`发现 ${failures.length} 处失效文档链接:\n    ${detail}`, 'error');
    }
});

runCheck('历史报告索引检查异常', () => {
    const { total, missing } = inspectReportIndex(root);
    if (missing.length === 0) {
        passCount++;
        logItem(`${total} 篇历史报告均已登记在 docs/reports/README.md`);
    } else {
        failCount++;
        logItem(`以下报告未登记在 docs/reports/README.md:\n    ${missing.join('\n    ')}`, 'error');
    }
});

const cleanIndexHtml = stripNonHtmlMarkup(indexHtml);

runCheck('输入框规范扫描异常', () => {
    const { count, nonCompliant } = inspectHtmlInputs(root, cleanIndexHtml, srcJsSources);
    if (nonCompliant.length === 0 && count > 0) {
        passCount++;
        logItem(`全站 ${count} 处文本输入框均符合 iOS >=16px 防自动放大规范`);
    } else {
        failCount++;
        logItem(`发现未适配 16px 的输入框:\n    ${nonCompliant.join('\n    ')}`, 'error');
    }
});

runCheck('按钮 type 属性规范扫描异常', () => {
    const { count, nonCompliant } = inspectButtonTypes(indexHtml, cleanIndexHtml);
    if (nonCompliant.length === 0 && count > 0) {
        passCount++;
        logItem(`src/index.html 的 ${count} 处 <button> 均显式声明有效 type 属性`);
    } else {
        failCount++;
        logItem(`发现缺少显式 type 属性的按钮 (可运行 npm run lint:fix 自动修复):\n    ${nonCompliant.join('\n    ')}`, 'error');
    }
});

runCheck('SVG 无障碍规范扫描异常', () => {
    const { count, nonCompliant } = inspectSvgAria(indexHtml, cleanIndexHtml);
    if (nonCompliant.length === 0 && count > 0) {
        passCount++;
        logItem(`src/index.html 的 ${count} 处内嵌 <svg> 均声明 aria-hidden、aria-label 或 role="img"`);
    } else {
        failCount++;
        logItem(`发现缺少无障碍属性的 SVG: ${nonCompliant.join(', ')}`, 'error');
    }
});

/** @type {ReturnType<typeof inspectCSSSources> | undefined} */
let cssInspection;
runCheck('CSS 语法分析异常', () => {
    /** @type {Array<{ file: string, content: string, lineOffset?: number, columnOffset?: number }>} */
    const sources = cssFiles.map(file => join(cssDir, file)).filter(file => existsSync(file))
        .map(file => ({ file: relative(root, file), content: readFileSync(file, 'utf-8') }));
    for (const block of indexHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
        const start = block.index + block[0].indexOf('>') + 1;
        const { line, col } = getLineCol(indexHtml, start);
        sources.push({ file: 'src/index.html', content: block[1], lineOffset: line - 1, columnOffset: col - 1 });
    }
    cssInspection = inspectCSSSources(sources);
    if (cssInspection.importantViolations.length === 0) {
        passCount++;
        logItem('CSS !important 校验通过，仅放行减弱动效媒体查询中的声明');
    } else {
        failCount++;
        logItem(`发现 ${cssInspection.importantViolations.length} 处白名单外 !important:\n    ${cssInspection.importantViolations.slice(0, 5).join('\n    ')}`, 'error');
    }
});

runCheck('CSS 前缀层叠顺序扫描异常', () => {
    if (!cssInspection) throw new Error('CSS 语法分析未完成');
    if (cssInspection.prefixViolations.length === 0) {
        passCount++;
        logItem('毛玻璃属性前缀顺序检查通过（-webkit- 前缀位于对应标准属性之前）');
    } else {
        failCount++;
        logItem(`CSS 前缀层叠顺序异常 (${cssInspection.prefixViolations.length} 处):\n    ${cssInspection.prefixViolations.join('\n    ')}`, 'error');
    }
});

runCheck('CSS :hover 前缀规范扫描异常', () => {
    if (!cssInspection) throw new Error('CSS 语法分析未完成');
    if (cssInspection.hoverViolations.length === 0) {
        passCount++;
        logItem('卡片与交互元素 :hover 规则均声明 body:not(.tab-blurred) 前缀');
    } else {
        failCount++;
        logItem(`CSS :hover 前缀规范异常 (${cssInspection.hoverViolations.length} 处):\n    ${cssInspection.hoverViolations.join('\n    ')}`, 'error');
    }
});

runCheck('DOM ID 与引用检查异常', () => {
    const domResult = inspectDomIntegrity(root, indexHtml, parsedJsSources);
    const errors = [];
    if (domResult.duplicateIds.length > 0) errors.push(`重复 ID: ${domResult.duplicateIds.join(', ')}`);
    if (domResult.missingCachedIds.length > 0) errors.push(`cacheDOM 丢失引用 ID: ${domResult.missingCachedIds.join(', ')}`);
    if (domResult.uncachedIds.length > 0) errors.push(`dom 访问的 ID 未注册缓存: ${domResult.uncachedIds.join(', ')}`);
    if (domResult.untypedIds.length > 0) errors.push(`dom 访问的 ID 未声明 DOMCache 类型: ${domResult.untypedIds.join(', ')}`);

    if (errors.length === 0 && domResult.domIdCount > 0) {
        passCount++;
        logItem(`src/index.html 的 ${domResult.domIdCount} 个 DOM ID 无重复，cacheDOM() 的 ${domResult.cachedCount} 个映射均指向现有节点`);
    } else {
        failCount++;
        logItem(`DOM ID 校验失败: ${errors.join(' | ')}`, 'error');
    }

    if (domResult.visibilityViolations.length === 0) {
        passCount++;
        logItem('受管理弹窗的显示生命周期由 OverlayStack 持有，普通元素可独立使用 hidden/display');
    } else {
        failCount++;
        logItem(`弹窗显示生命周期门禁失败: ${domResult.visibilityViolations.map(file => file.slice(root.length + 1)).join(', ')}`, 'error');
    }
});

runCheck('书签 Schema 规范检查异常', () => {
    const { totalBookmarks, errors } = inspectBookmarksData(root);
    if (errors.length === 0) {
        passCount++;
        logItem(`${totalBookmarks} 个预设书签字段、本地 PNG 文件头与方形尺寸、HTTPS 前缀及简介长度检查通过`);
    } else {
        failCount++;
        logItem(`书签 Schema 与本地图标校验失败 (${errors.length} 处):\n    ${errors.slice(0, 5).join('\n    ')}`, 'error');
    }
});

runCheck('字体抗锯齿门禁扫描异常', () => {
    if (!cssInspection) throw new Error('CSS 语法分析未完成');
    if (cssInspection.fontSmoothingViolations.length === 0) {
        passCount++;
        logItem('全站字体排版纯净合规（严禁人为添加 -webkit-font-smoothing 降级抗锯齿）');
    } else {
        failCount++;
        logItem(`检测到非法 font-smoothing 属性 (${cssInspection.fontSmoothingViolations.length} 处):\n    ${cssInspection.fontSmoothingViolations.join('\n    ')}`, 'error');
    }
});

try {
    const summary = await inspectSharedHeadConfig(root, indexHtml);
    passCount++;
    logItem(`首屏共享配置单一真理源：${summary}，注入插槽与本地资源一致`);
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

runCheck('Chrome 扩展权限一致性检查失败', () => {
    const domainCount = inspectExtensionManifestPermissions(root, parsedJsSources);
    passCount++;
    logItem(`Chrome 扩展 Manifest 已覆盖静态提取的 ${domainCount} 个 API 域名，host_permissions 与 connect-src 域名集合一致`);
});

const elapsed = Date.now() - startTime;
console.log(`\n${c.gray}${HR_DOUBLE}${c.reset}`);
if (failCount === 0) {
    console.log(`${c.green}${c.bold}✨ 全部 ${passCount} 项静态语法与规范检查通过！${c.reset}${c.dim} (耗时: ${elapsed}ms)${c.reset}`);
} else {
    console.log(`${c.red}${c.bold}❌ 检测到 ${failCount} 项检查失败 (共 ${passCount + failCount} 项)！${c.reset}${c.dim} (耗时: ${elapsed}ms)${c.reset}`);
}
console.log(`${c.gray}${HR_DOUBLE}${c.reset}\n`);

process.exit(failCount ? 1 : 0);
