import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateIconPng } from '../icon-png.mjs';

/**
 * 校验 bookmarks.json Schema、HTTPS 链接、本地 PNG 图标与简介字数限制
 * @param {string} root
 */
export function inspectBookmarksData(root) {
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
        if (typeof bm.url !== 'string' || !bm.url.startsWith('https://') || !URL.canParse(bm.url)) errors.push(`${prefix} URL 必须为有效的 HTTPS 地址 (当前: ${bm.url})`);

        if (!bm.icon || typeof bm.icon !== 'string') {
            errors.push(`${prefix} 缺少有效 icon`);
        } else if (!/^\.\/icons\/[\w.-]+\.png$/.test(bm.icon)) {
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

    return { totalBookmarks, errors };
}
