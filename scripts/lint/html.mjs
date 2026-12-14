import { chmodSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getLineCol } from './ast.mjs';

/** 剥离 script/style/注释内容并保留换行偏移，供纯 HTML 静态扫描使用。
 * @param {string} html
 */
export function stripNonHtmlMarkup(html) {
    return html.replace(/(<(script|style)\b[^>]*>[\s\S]*?<\/\2>|<!--[\s\S]*?-->)/gi,
        match => match.replace(/[^\n]/g, ' '));
}

/**
 * 自动补齐机械性的 <button type="button"> 与 <svg aria-hidden="true">
 * @param {string} htmlPath
 * @param {string} indexHtml
 * @returns {{ indexHtml: string, fixCount: number }}
 */
export function applyHtmlAutoFixes(htmlPath, indexHtml) {
    let fixCount = 0;
    const fixedHtml = indexHtml.split(/(<(script|style)\b[^>]*>[\s\S]*?<\/\2>|<!--[\s\S]*?-->)/gi)
        .map((part, index) => {
            if (!part || index % 3 !== 0) return part;
            let next = part.replace(/<button\b(?![^>]*\btype=)/gi, () => {
                fixCount++;
                return '<button type="button"';
            });
            next = next.replace(/<svg\b(?![^>]*\b(aria-hidden|aria-label|role)=)/gi, () => {
                fixCount++;
                return '<svg aria-hidden="true"';
            });
            return next;
        }).join('');

    if (fixCount === 0) return { indexHtml, fixCount: 0 };

    const tempPath = `${htmlPath}.tmp-${process.pid}-${Date.now()}`;
    try {
        const mode = statSync(htmlPath).mode & 0o777;
        writeFileSync(tempPath, fixedHtml, { encoding: 'utf-8', flag: 'wx', mode, flush: true });
        chmodSync(tempPath, mode);
        renameSync(tempPath, htmlPath);
    } finally {
        if (existsSync(tempPath)) {
            try { rmSync(tempPath, { force: true }); } catch {}
        }
    }
    return { indexHtml: fixedHtml, fixCount };
}

/**
 * 校验文本输入框是否满足 iOS >=16px 防自动放大规范
 * @param {string} root
 * @param {string} cleanIndexHtml
 * @param {Array<{ file: string, content: string }>} srcJsSources
 */
export function inspectHtmlInputs(root, cleanIndexHtml, srcJsSources) {
    const inputSources = [{ file: 'src/index.html', content: cleanIndexHtml }, ...srcJsSources];
    const textInputTypes = new Set(['text', 'search', 'url', 'email', 'tel', 'password']);
    const inputMatches = inputSources.flatMap(source => [...source.content.matchAll(/<input\b([^>]*)>/gi)]
        .filter(match => {
            const typeMatch = match[1].match(/\btype=["']([^"']+)["']/i);
            return !typeMatch || textInputTypes.has(typeMatch[1].toLowerCase());
        })
        .map(match => ({ match, ...source })));

    /** @type {string[]} */
    const nonCompliant = [];
    const mainCss = readFileSync(join(root, 'src', 'styles', 'main.css'), 'utf-8');
    const hasMouseDesktopGuard = /@custom-variant\s+mouse-desktop\s*\{\s*@media\s*\(min-width:\s*640px\)\s*and\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)\s*\{\s*@media\s+not\s+all\s+and\s*\(any-pointer:\s*coarse\)\s*\{\s*@slot;\s*\}\s*\}\s*\}/.test(mainCss);
    const bookmarkEditorPath = join(root, 'src', 'js', 'modules', 'bookmarks', 'bookmark-editor.js');

    for (const { match, file, content } of inputMatches) {
        const tag = match[0];
        const has16pxPlus = /text-(base|lg|xl|2xl|3xl)/.test(tag);
        const classes = tag.match(/class=["']([^"']*)["']/)?.[1] || '';
        const smallerOverrides = [...classes.matchAll(/(?:^|\s)((?:[\w-]+:)*text-(?:xs|sm|2xs))(?=\s|$)/g)].map(m => m[1]);
        const isBookmarkEditorInput = file === bookmarkEditorPath && /(?:^|\s)edit-(?:name|url)(?=\s|$)/.test(classes);
        const isWallpaperUrlInput = file === 'src/index.html' && /\bid=["']urlBgInput["']/.test(tag);
        const hasSmallerOverride = smallerOverrides.some(token =>
            token !== 'mouse-desktop:text-xs' || !(isBookmarkEditorInput || isWallpaperUrlInput) || !hasMouseDesktopGuard);
        if (!has16pxPlus || hasSmallerOverride) {
            const { line, col } = getLineCol(content, match.index);
            const idMatch = tag.match(/id=["']([^"']+)["']/);
            const idDesc = idMatch ? `#${idMatch[1]}` : tag.slice(0, 30);
            nonCompliant.push(`${file}:${line}:${col} (<input ${idDesc}> 触屏字号必须 >=16px；仅书签编辑器与壁纸直链允许 mouse-desktop:text-xs)`);
        }
    }

    return { count: inputMatches.length, nonCompliant };
}

/**
 * @param {string} indexHtml
 * @param {string} cleanIndexHtml
 */
export function inspectButtonTypes(indexHtml, cleanIndexHtml) {
    const buttonMatches = [...cleanIndexHtml.matchAll(/<button\b([^>]*)>/gi)];
    /** @type {string[]} */
    const nonCompliant = [];
    for (const match of buttonMatches) {
        const attrs = match[1];
        if (!/\btype=["'](button|submit|reset)["']/i.test(attrs)) {
            const { line, col } = getLineCol(indexHtml, match.index);
            const idMatch = attrs.match(/id=["']([^"']+)["']/i);
            const idDesc = idMatch ? `#${idMatch[1]}` : match[0].slice(0, 30);
            nonCompliant.push(`src/index.html:${line}:${col} (<button ${idDesc}>)`);
        }
    }
    return { count: buttonMatches.length, nonCompliant };
}

/**
 * @param {string} indexHtml
 * @param {string} cleanIndexHtml
 */
export function inspectSvgAria(indexHtml, cleanIndexHtml) {
    const svgMatches = [...cleanIndexHtml.matchAll(/<svg\b([^>]*)>/gi)];
    /** @type {string[]} */
    const nonCompliant = [];
    for (const match of svgMatches) {
        const attrs = match[1];
        const hasA11y = /\baria-hidden=["']true["']/i.test(attrs) || /\baria-label=["'][^"']+["']/i.test(attrs) || /\brole=["']img["']/i.test(attrs);
        if (!hasA11y) {
            const { line, col } = getLineCol(indexHtml, match.index);
            const classMatch = attrs.match(/class=["']([^"']+)["']/i);
            const clsDesc = classMatch ? `.${classMatch[1].split(' ')[0]}` : match[0].slice(0, 30);
            nonCompliant.push(`src/index.html:${line}:${col} (<svg ${clsDesc}>)`);
        }
    }
    return { count: svgMatches.length, nonCompliant };
}

/**
 * 校验首屏共享配置单一真理源与 HTML 构建插槽
 * @param {string} root
 * @param {string} indexHtml
 */
export async function inspectSharedHeadConfig(root, indexHtml) {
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

    /** @type {string[]} */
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
        '/* INJECT_IMAGE_HASHES */ {}',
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
    return `${PRESET_BACKGROUNDS.length} 张壁纸、${engineMetaKeys.length} 个引擎、${Object.keys(WEATHER_EMOJI_MAP).length} 个天气图标`;
}
