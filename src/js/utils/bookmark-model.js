/** 书签字段清洗、共享 URL 标识与图标地址推导；不读取 DOM 或持久化数据。 */
import { t, getLocale } from '../core/i18n.js';
import { CONFIG } from '../config/constants.js';
import { safeUrl } from './helpers.js';

/** @param {string | undefined | null} url */
function safeUrlHref(url) {
    if (!url) return '';
    try {
        return new URL(url).href;
    } catch {
        return url;
    }
}

/** @type {WeakMap<object, Map<string, string>>} */
const canonicalMapCache = new WeakMap();

/** 将旧中文预设链接映射回共享书签标识。
 * @param {string} url
 */
export function canonicalBookmarkUrl(url) {
    if (!url) return '';
    const catalogs = typeof window !== 'undefined' ? window.__GLASS_I18N__?.catalogs : undefined;
    if (!catalogs) return url;
    let map = canonicalMapCache.get(catalogs);
    if (!map) {
        map = new Map();
        for (const canonical of Object.keys(catalogs.en?.bookmarks ?? {})) {
            map.set(safeUrlHref(canonical), canonical);
        }
        for (const [canonical, bookmark] of Object.entries(catalogs['zh-CN']?.bookmarks ?? {})) {
            map.set(safeUrlHref(canonical), canonical);
            if (bookmark.url) map.set(safeUrlHref(bookmark.url), canonical);
            if (bookmark.legacyUrl) map.set(safeUrlHref(bookmark.legacyUrl), canonical);
        }
        canonicalMapCache.set(catalogs, map);
    }
    return map.get(safeUrlHref(url)) || url;
}

/** 解析内置书签在当前语言下实际打开的目标地址，不改写保存标识。
 * @param {string} url
 */
export function localizeBookmarkUrl(url) {
    const catalog = typeof window !== 'undefined' ? window.__GLASS_I18N__?.catalogs?.[getLocale()] : undefined;
    const canonical = canonicalBookmarkUrl(url);
    return catalog?.bookmarks[canonical]?.url || canonical;
}

/**
 * 规范化用户输入的 URL：去除首尾空格、补 https://，旧中文预设入口对应到共享 URL
 * @param {string} url
 * @returns {string} 规范化后的 URL，空输入返回 ''
 */
export function normalizeUrl(url) {
    url = String(url || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) {
        return canonicalBookmarkUrl('https://' + url);
    }
    return canonicalBookmarkUrl(url);
}

/** @param {unknown} value */
export function normalizeBookmarkUrl(value) {
    const rawUrl = typeof value === 'string' ? value.trim() : '';
    if (/^[a-z][a-z\d+.-]*:(?!\d+(?:[/?#]|$))/i.test(rawUrl) && !/^https?:\/\//i.test(rawUrl)) return '';
    const url = normalizeUrl(rawUrl);
    if (!url) return '';
    try { return new URL(url).hostname ? url : ''; } catch { return ''; }
}

/** 按浏览器实际解析的地址比较，保留存储中的首条书签及目录的共享 URL。
 * @param {string} url
 */
export function bookmarkUrlKey(url) {
    const normalized = normalizeUrl(url);
    if (!normalized) return '';
    try {
        return new URL(normalized).href;
    } catch {
        return '';
    }
}

/**
 * 从给定的 URL 字符串中安全提取规范化 Hostname 并剥离前缀 www.
 * @param {string} url
 * @returns {string} 规范化 Hostname 或 ''
 */
function getHostname(url) {
    try {
        return new URL(normalizeUrl(url)).hostname.replace(/^www\./, '');
    } catch {
        return '';
    }
}

/**
 * 从 URL 域名中提取用于兜底展示的站点名称
 * @param {string} url - 站点 URL 字符串
 * @returns {string} 提取到的站点名称或'书签'兜底文本
 */
export function deriveNameFromUrl(url) {
    const host = getHostname(url);
    return (host ? host.split('.')[0] : '') || t('ui.bookmark');
}

/**
 * 根据书签 URL 自动推断其 favicon 地址（通过 a.favicon.im 服务）
 * @param {string} url - 书签的目标 URL
 * @returns {string} a.favicon.im 代理地址，URL 解析失败时返回 ''
 */
export function faviconFromUrl(url) {
    const host = getHostname(url);
    return host ? 'https://a.favicon.im/' + host : '';
}

/**
 * URL 变更时按新地址推导图标，等价地址保留原图标。
 * @param {string} url - 已清洗的书签 URL
 * @param {unknown} icon
 * @param {string} [origUrl]
 */
export function resolveBookmarkIcon(url, icon, origUrl = '') {
    if (!url) return '';
    const original = bookmarkUrlKey(origUrl);
    const customIcon = typeof icon === 'string' ? icon.trim() : '';
    const maxIconChars = CONFIG.SECURITY.MAX_ICON_CHARS || 2048;
    if (customIcon && customIcon.length <= maxIconChars && (!original || original === bookmarkUrlKey(url)) && safeUrl(customIcon) !== '#') return customIcon;
    return faviconFromUrl(url);
}

/** @param {unknown} value @returns {import('../types').CustomMetaItem} */
export function normalizeBookmarkOverrides(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const { name, icon, desc } = /** @type {import('../types').CustomMetaItem} */ (value);
    const trimmedIcon = typeof icon === 'string' ? icon.trim() : '';
    const maxIconChars = CONFIG.SECURITY.MAX_ICON_CHARS || 2048;
    return {
        ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, CONFIG.SECURITY.MAX_NAME_CHARS) } : {}),
        ...(trimmedIcon && trimmedIcon.length <= maxIconChars && safeUrl(trimmedIcon) !== '#' ? { icon: trimmedIcon } : {}),
        ...(typeof desc === 'string' ? { desc: desc.trim().slice(0, CONFIG.SECURITY.MAX_DESC_CHARS) } : {})
    };
}

/**
 * 书签入口共用的字段清洗。
 * @param {any} item
 * @param {string} [fallbackName]
 * @param {string} [origUrl] - 仅由草稿收集传入
 * @returns {import('../types').BookmarkItem | null}
 */
export function normalizeBookmark(item, fallbackName = '', origUrl = '') {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const value = typeof item.name === 'string' || typeof item.name === 'number' ? String(item.name) : '';
    const name = (value || fallbackName).trim().slice(0, CONFIG.SECURITY.MAX_NAME_CHARS);
    const url = normalizeBookmarkUrl(item.url);
    if (!name || !url) return null;
    /** @type {import('../types').BookmarkItem} */
    const bookmark = { name, url, icon: resolveBookmarkIcon(url, item.icon, origUrl) };
    // 缺省继承目录简介，空字符串是明确清空；不能将两者归并。
    if (typeof item.desc === 'string') bookmark.desc = item.desc.trim().slice(0, CONFIG.SECURITY.MAX_DESC_CHARS);
    if (item.overrides && typeof item.overrides === 'object' && !Array.isArray(item.overrides)) {
        bookmark.overrides = normalizeBookmarkOverrides(item.overrides);
    }
    return bookmark;
}

/**
 * 清洗列表，同一共享 URL 保留第一条有效书签。
 * @template T
 * @param {T[]} items
 * @param {(item: T) => import('../types').BookmarkItem | null} normalizeItem
 */
export function normalizeBookmarks(items, normalizeItem) {
    const unique = new Map();
    for (const item of items) {
        const bookmark = normalizeItem(item);
        if (bookmark) {
            const key = bookmarkUrlKey(bookmark.url);
            if (!unique.has(key)) unique.set(key, bookmark);
        }
    }
    return [...unique.values()];
}

/**
 * 根据站点 URL 或原图标 URL 推断备用 Favicon 地址（通过 Google S2 服务）
 * @param {string} url - 书签目标 URL 或失效的图标 URL
 * @returns {string} Google S2 图标代理地址，无法推断时返回 ''
 */
export function faviconFallbackFromUrl(url) {
    if (!url) return '';
    let host = getHostname(url);
    if (!host || host === 'a.favicon.im') {
        try {
            const u = new URL(normalizeUrl(url));
            if (u.hostname === 'a.favicon.im' || u.hostname === 'www.a.favicon.im') {
                host = u.pathname.replace(/^\/+/, '').split('/')[0];
            }
        } catch {
            // ignore
        }
    }
    return host ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=${CONFIG.UI.FAVICON_FALLBACK_SIZE}` : '';
}
