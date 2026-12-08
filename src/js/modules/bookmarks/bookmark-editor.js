import { settleAnimation } from '../../core/motion.js';
import { t } from '../../core/i18n.js';
import { CONFIG } from '../../config/constants.js';
import { escapeHtml, safeUrl } from '../../utils/helpers.js';
import { bookmarkUrlKey, normalizeBookmarkUrl, normalizeBookmark, normalizeBookmarks, normalizeBookmarkOverrides, resolveBookmarkIcon } from '../../utils/bookmark-model.js';
import { createLetterBadgeHtml, handleFaviconFailure, checkImageReady } from '../../utils/favicon.js';
import { modalState } from '../../state/store.js';
import { appendBookmarkDraft } from '../../state/bookmark-draft.js';
import { dom } from '../../state/dom.js';

export function updateAllBookmarkCounters() {
    const text = t('bookmark.count', { count: modalState.draftBookmarks.length });
    const badge = dom.bookmarkCountBadge;
    const pickerCount = dom.pickerCount;
    if (badge && badge.textContent !== text) badge.textContent = text;
    if (pickerCount && pickerCount.textContent !== text) pickerCount.textContent = text;
}

/** @param {import('../../types').DraftBookmarkItem} item */
export function getEditFaviconInner(item) {
    const { name, icon, origUrl } = item;
    const initial = [...(name || '?').trim()][0]?.toUpperCase() || '?';
    const url = normalizeBookmarkUrl(item.url);
    const faviconUrl = resolveBookmarkIcon(url, icon, origUrl);
    const safeFavicon = faviconUrl ? safeUrl(faviconUrl) : '';
    if (safeFavicon && safeFavicon !== '#') {
        return `<div class="icon-box icon-box-sm pointer-events-none select-none"><img src="${safeFavicon}" width="${CONFIG.UI.ICON_SIZE_SM}" height="${CONFIG.UI.ICON_SIZE_SM}" data-initial="${escapeHtml(initial)}" data-url="${safeUrl(url)}" class="edit-favicon-img pointer-events-none select-none" alt="" decoding="async" draggable="false"></div>`;
    }
    return createLetterBadgeHtml(initial, 'icon-box-sm edit-favicon-initial', 'text-2xs font-semibold');
}

/**
 * @param {HTMLImageElement} img
 */
export function handleEditIconError(img) {
    handleFaviconFailure(img, img => {
        const initial = img.dataset.initial || '?';
        const box = img.closest('.edit-favicon-box');
        if (box) {
            box.innerHTML = createLetterBadgeHtml(initial, 'icon-box-sm edit-favicon-initial', 'text-2xs font-semibold');
        }
    });
}

/** @param {import('../../types').DraftBookmarkItem} item */
function getEditRowHTML(item) {
    const { name, url, id } = item;
    const safeId = escapeHtml(id);
    return `
        <div role="listitem" class="edit-row-card flex items-center gap-1.5 sm:gap-2 p-1.5 sm:p-2 bg-white/5 border border-white/10 apple-radius glass-interactive mb-1.5 shadow-xs" data-id="${safeId}" draggable="false">
            <div class="flex items-center gap-1 shrink-0">
                <button type="button" class="drag-handle touch-none p-1 size-7 flex items-center justify-center shrink-0 text-white/30 cursor-grab active:cursor-grabbing rounded-lg glass-interactive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40" title="${escapeHtml(t('ui.drag.or.press.alt.to.reorder'))}" aria-label="${escapeHtml(t('bookmark.reorderLabel', { name }))}">
                    <svg class="size-3.5 pointer-events-none" aria-hidden="true"><use href="#icon-drag"/></svg>
                </button>
                <div class="edit-favicon-box shrink-0 flex items-center justify-center text-white/90 select-none pointer-events-none">
                    ${getEditFaviconInner(item)}
                </div>
            </div>
            <div class="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-3 items-center gap-1 sm:gap-1.5">
                <input type="text" id="bm-name-${safeId}" name="bookmark_name_${safeId}" class="edit-name w-full min-w-0 bg-black/25 border border-white/10 rounded-lg px-2.5 py-1 sm:py-1.5 text-base mouse-desktop:text-xs text-white/90 focus:border-white/40 focus:bg-black/40 focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none outline-none transition-colors font-medium" value="${escapeHtml(name)}" placeholder="${escapeHtml(t('ui.bookmark.name'))}" aria-label="${escapeHtml(t('ui.bookmark.name'))}">
                <input type="text" id="bm-url-${safeId}" name="bookmark_url_${safeId}" inputmode="url" autocapitalize="off" class="edit-url w-full min-w-0 sm:col-span-2 bg-black/25 border border-white/10 rounded-lg px-2.5 py-1 sm:py-1.5 text-base mouse-desktop:text-xs text-white/60 focus:border-white/40 focus:bg-black/40 focus:text-white focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none outline-none transition-colors font-mono" value="${escapeHtml(url)}" placeholder="https://..." aria-label="${escapeHtml(t('ui.bookmark.url'))}">
            </div>
            <button type="button" class="del-btn shrink-0 size-7 sm:size-8 p-1 enabled:hover:bg-red-500/20 rounded-full text-white/30 enabled:hover:text-red-400 flex items-center justify-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:ring-offset-1 focus-visible:ring-offset-slate-900 disabled:opacity-50 disabled:cursor-not-allowed" title="${escapeHtml(t('ui.delete.bookmark'))}" aria-label="${escapeHtml(t('ui.delete.bookmark'))}">
                <svg class="size-4 pointer-events-none" aria-hidden="true"><use href="#icon-trash"/></svg>
            </button>
        </div>
    `;
}

/**
 * 创建并追加一条草稿书签行到编辑列表
 * @param {{ name?: string, url?: string, icon?: string, desc?: string, overrides?: import('../../types').CustomMetaItem, focus?: boolean }} [options]
 * @returns {HTMLElement|null} 创建的 DOM 节点
 */
export function appendDraftBookmarkRow({ name = '', url = '', icon = '', desc, overrides = {}, focus = false } = {}) {
    const rowId = `bm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newBm = appendBookmarkDraft({
        id: rowId,
        name,
        url,
        icon: icon || '',
        origUrl: url || '',
        desc,
        overrides
    });

    const editList = dom.editList;
    if (!editList) return null;

    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = getEditRowHTML(newBm).trim();
    const div = /** @type {HTMLElement|null} */ (tempDiv.firstElementChild);
    if (!div) return null;

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const easing = motion.matches ? '' : getComputedStyle(editList).getPropertyValue('--ease-spring').trim();
    editList.appendChild(div);
    if (!motion.matches) {
        const animation = div.animate([
            { opacity: 0, transform: 'translateY(-8px) scale(0.97)' },
            { opacity: 1, transform: 'translateY(0) scale(1)' }
        ], { duration: 220, easing });
        settleAnimation(animation, motion);
    }

    const newImg = /** @type {HTMLImageElement|null} */ (div.querySelector('.edit-favicon-img'));
    if (newImg) {
        checkImageReady(newImg, handleEditIconError);
    }

    if (focus) {
        const input = /** @type {HTMLInputElement|null} */ (div.querySelector('.edit-name'));
        input?.focus();
    }

    updateAllBookmarkCounters();
    return div;
}

/** 只渲染当前内存草稿；替换数据由 replaceBookmarkDraft() 负责。 */
export function renderEditList() {
    const editList = dom.editList;
    if (!editList) return;
    editList.innerHTML = '<span class="bookmark-sort-status sr-only" role="status" aria-live="polite"></span>' + modalState.draftBookmarks.map(getEditRowHTML).join('');
    updateAllBookmarkCounters();

    editList.querySelectorAll('img.edit-favicon-img').forEach(img => {
        checkImageReady(/** @type {HTMLImageElement} */ (img), handleEditIconError);
    });
}

/**
 * 从内存草稿收集并清洗书签，不反向解析 DOM。
 * @param {() => void} [onInvalid] - 已保存或已填写的行无法保存时通知调用方。
 * @returns {import('../../types').BookmarkItem[]}
 */
export function collectEditData(onInvalid) {
    return normalizeBookmarks(modalState.draftBookmarks, item => {
        const bookmark = normalizeBookmark(item, '', item.origUrl);
        if (!bookmark) {
            if (item.origUrl || item.name.trim() || item.url.trim()) onInvalid?.();
            return null;
        }
        if (item.origUrl && bookmarkUrlKey(item.origUrl) !== bookmarkUrlKey(bookmark.url)) {
            // 改换目标时保留表单文字，原地址的图标随地址解绑。
            bookmark.overrides = normalizeBookmarkOverrides({ name: bookmark.name, desc: bookmark.desc });
        }
        return bookmark;
    });
}

export function getExistingUrls() {
    const urls = new Set();
    for (const bm of modalState.draftBookmarks) {
        const norm = normalizeBookmarkUrl(bm.url);
        if (norm) urls.add(bookmarkUrlKey(norm));
    }
    return urls;
}
