/** 设置面板的语言选择与壁纸直链控件。 */
import { t, getLanguagePreference } from '../../core/i18n.js';
import { OverlayStack } from '../../core/overlay-stack.js';
import { modalState } from '../../state/store.js';
import { dom } from '../../state/dom.js';
import { discardWallpaperDraftSelection, previewDraftWallpaper, showWallpaperError } from '../wallpaper/wallpaper.js';

let initialLanguageOnOpen = 'auto';

export function openLanguageModal(trigger = dom.languageBtn) {
    initialLanguageOnOpen = modalState.draftLanguage || 'auto';
    syncLanguageUI();
    OverlayStack.push('languageModal', cancelLanguageModal, trigger);
}

export function cancelLanguageModal() {
    modalState.draftLanguage = initialLanguageOnOpen;
    syncLanguageUI();
    closeLanguageModal();
}

/** 确认语言选择，只有偏离会话基线时才需要保存整份设置。 */
export function confirmLanguageModal(baselineLang = getLanguagePreference()) {
    const changed = modalState.draftLanguage !== baselineLang;
    closeLanguageModal();
    return changed;
}

/** @param {string} lang */
export function selectLanguage(lang) {
    modalState.draftLanguage = lang;
    syncLanguageUI();
}

export function closeLanguageModal() {
    OverlayStack.pop('languageModal');
}

export function syncLanguageUI() {
    const currentLang = modalState.draftLanguage || 'auto';
    dom.languageList?.querySelectorAll('button[data-lang]').forEach(el => {
        const btn = /** @type {HTMLButtonElement} */ (el);
        const isSelected = btn.dataset.lang === currentLang;
        btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
        btn.tabIndex = isSelected ? 0 : -1;
        btn.autofocus = isSelected;
        btn.classList.toggle('selected', isSelected);
        btn.querySelector('.lang-check')?.classList.toggle('opacity-0', !isSelected);
    });
}

/** 打开壁纸直链输入行 */
export function openWallpaperUrlInput() {
    const current = modalState.draftWallpaper || '';
    if (dom.urlBgInput) dom.urlBgInput.value = typeof current === 'string' && current.startsWith('http') ? current : '';
    dom.urlBgBtnGroup?.classList.add('hidden');
    dom.urlBgInputRow?.classList.remove('hidden');
    dom.urlBgInput?.focus();
}

/** 提交壁纸直链输入行并触发草稿预览 */
export function submitWallpaperUrlInput() {
    const trimmed = (dom.urlBgInput?.value || '').trim();
    closeWallpaperUrlInput();
    if (!trimmed) return;
    let imageUrl;
    try {
        if (!/^https?:\/\//i.test(trimmed)) throw new Error('Invalid image URL');
        imageUrl = new URL(trimmed);
        // 外部图片遵循 img-src https:；同源本地 HTTP 图片仍允许加载。
        if (imageUrl.protocol === 'http:' && imageUrl.origin !== location.origin) {
            imageUrl.protocol = 'https:';
        }
    } catch {
        discardWallpaperDraftSelection();
        showWallpaperError(t('ui.enter.a.valid.image.url.starting'));
        return;
    }
    previewDraftWallpaper(imageUrl.href);
}

/** 关闭并清空壁纸直链输入行，恢复操作按钮组 */
export function closeWallpaperUrlInput() {
    const inputRow = dom.urlBgInputRow;
    if (inputRow && !inputRow.classList.contains('hidden')) {
        const restoreFocus = inputRow.contains(document.activeElement);
        inputRow.classList.add('hidden');
        const btnGroup = dom.urlBgBtnGroup;
        btnGroup?.classList.remove('hidden');
        const urlInput = dom.urlBgInput;
        if (urlInput) urlInput.value = '';
        if (restoreFocus) dom.urlBgBtn?.focus({ preventScroll: true });
    }
}
