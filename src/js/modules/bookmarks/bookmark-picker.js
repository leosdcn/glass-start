/**
 * 预置书签目录挑选器模块
 * 处理备选书签卡片渲染、动态可用性过滤以及挑选器弹窗生命周期。
 */
import { t } from '../../core/i18n.js';
import { escapeHtml } from '../../utils/helpers.js';
import { bookmarkUrlKey } from '../../utils/bookmark-model.js';
import { pageData } from '../../state/store.js';
import { dom } from '../../state/dom.js';
import { OverlayStack } from '../../core/overlay-stack.js';
import { getFaviconHTML, getCategoryIconHTML, checkImageReady, handleIconError } from '../../utils/favicon.js';
import { getCategoryCatalog } from '../../utils/category-catalog.js';
import { updateAllBookmarkCounters, getExistingUrls, appendDraftBookmarkRow } from './bookmark-editor.js';

function initPickerFaviconObserver() {
    const container = dom.pickerContent;
    if (!container) return;
    container.querySelectorAll('img.lazy-icon').forEach(img => {
        checkImageReady(/** @type {HTMLImageElement} */ (img), handleIconError);
    });
}

/** @type {import('../../types').CategoryCatalog | null} */
let pickerCatalog = null;
/** @type {Element | null} */
let pickerRoot = null;
/** @type {{ button: HTMLButtonElement, key: string, name: string }[]} */
let pickerEntries = [];
/** @type {Set<string>} */
let pickerSelection = new Set();
/** @type {HTMLElement | null} */
let lastAddedRow = null;

/**
 * 获取当前已存在于编辑列表或已添加的 URL 集合并渲染备选卡片
 * @returns {void}
 */
function renderPickerCategories() {
    const pickerContent = dom.pickerContent;
    if (!pickerContent) return;
    const catalog = getCategoryCatalog(pageData.categories);
    if (pickerCatalog === catalog && pickerContent.firstElementChild === pickerRoot) {
        updatePickerAvailability();
        updateAllBookmarkCounters();
        return;
    }
    const urls = getExistingUrls();
    const sortedCats = catalog.sorted;
    /** @type {{ key: string, name: string }[]} */
    const entries = [];

    pickerContent.innerHTML = sortedCats.map(cat => {
        const sortedBookmarks = cat.sortedBookmarks;
        return `
        <div>
            <div class="flex items-center gap-1.5 mb-1.5 pb-1 border-b border-white/5">
                <span class="size-4 shrink-0 flex items-center justify-center">${getCategoryIconHTML(cat.icon, 'size-3.5')}</span>
                <h4 class="text-xs font-medium text-white/70">${escapeHtml(cat.name)}</h4>
                <span class="ml-auto text-2xs text-white/45 tabular-nums">${cat.bookmarks.length}</span>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-1">
                ${sortedBookmarks.map(bm => {
                    const key = bookmarkUrlKey(bm.url);
                    entries.push({ key, name: bm.name });
                    const exists = urls.has(key);
                    const faviconHtml = getFaviconHTML(bm, 'sm');
                    return `
                        <button type="button" class="w-full flex items-center gap-2 px-2 py-1.5 rounded-control picker-item text-left select-none ${exists ? 'opacity-55 cursor-not-allowed' : 'cursor-pointer'}" ${exists ? 'disabled aria-disabled="true"' : ''} aria-label="${exists ? escapeHtml(t('bookmark.existsLabel', { name: bm.name })) : escapeHtml(t('bookmark.addLabel', { name: bm.name }))}" data-url="${escapeHtml(bm.url)}">
                            ${faviconHtml}
                            <span class="text-xs text-white/85 truncate flex-1 min-w-0">${escapeHtml(bm.name)}</span>
                            ${exists
                                ? `<span class="text-2xs text-white/70 shrink-0">${escapeHtml(t('ui.already.added'))}</span>`
                                : '<span class="text-white/50 shrink-0 text-sm">+</span>'
                            }
                        </button>
                    `;
                }).join('')}
            </div>
        </div>
    `;
    }).join('');
    pickerCatalog = catalog;
    pickerRoot = pickerContent.firstElementChild;
    pickerEntries = Array.from(pickerContent.querySelectorAll('.picker-item'), (node, i) => ({
        button: /** @type {HTMLButtonElement} */ (node), ...entries[i]
    }));
    pickerSelection = urls;
    updateAllBookmarkCounters();
    initPickerFaviconObserver();
}

/** 草稿成员变化只更新受影响的卡片，保留已经加载的图片及滚动位置。 */
function updatePickerAvailability(urls = getExistingUrls()) {
    if (urls.size === pickerSelection.size && [...urls].every(key => pickerSelection.has(key))) return;
    pickerSelection = urls;
    for (const [index, { button, key, name }] of pickerEntries.entries()) {
        const exists = urls.has(key);
        if (button.disabled === exists) continue;
        if (exists && button === document.activeElement) {
            const next = pickerEntries.slice(index + 1).find(entry => !urls.has(entry.key))
                ?? pickerEntries.slice(0, index).reverse().find(entry => !urls.has(entry.key));
            (next?.button ?? dom.donePickerBtn)?.focus();
        }
        button.disabled = exists;
        button.classList.toggle('opacity-55', exists);
        button.classList.toggle('cursor-not-allowed', exists);
        button.classList.toggle('cursor-pointer', !exists);
        if (exists) button.setAttribute('aria-disabled', 'true');
        else button.removeAttribute('aria-disabled');
        button.setAttribute('aria-label', exists ? t('bookmark.existsLabel', { name }) : t('bookmark.addLabel', { name }));
        const status = button.lastElementChild;
        if (status) {
            status.textContent = exists ? t('ui.already.added') : '+';
            status.className = exists ? 'text-2xs text-white/70 shrink-0' : 'text-white/50 shrink-0 text-sm';
        }
    }
}

/** @param {string} url */
export function addBookmarkFromPicker(url) {
    const key = bookmarkUrlKey(url);
    const bookmark = getCategoryCatalog(pageData.categories).byUrl.get(key);
    if (!bookmark) return;
    const urls = getExistingUrls();
    if (urls.has(key)) return;
    lastAddedRow = appendDraftBookmarkRow({ ...bookmark, overrides: {} });
    urls.add(key);
    updatePickerAvailability(urls);
}

/**
 * @param {Element | null} [triggerEl]
 */
export function openBookmarkPicker(triggerEl = null) {
    const opener = triggerEl || document.activeElement || dom.togglePickerBtn;
    renderPickerCategories();
    OverlayStack.push('bookmarkPicker', closeBookmarkPicker, opener);
}

export function closeBookmarkPicker() {
    const closed = OverlayStack.pop('bookmarkPicker');
    const row = lastAddedRow;
    lastAddedRow = null;
    if (closed && row) requestAnimationFrame(async () => {
        // 入场动画会暂时移动行的位置，等它结束再对齐。
        await Promise.allSettled(row.getAnimations().map(animation => animation.finished));
        if (OverlayStack.top()?.id === 'editModal' && row.parentElement === dom.editList) {
            row.scrollIntoView({ block: 'nearest' });
        }
    });
}
