import { t, getLocale } from './i18n.js';
import { CONFIG } from '../config/constants.js';
import { ACTIVATE_UPDATE } from '../utils/offline-cache.js';
import { dom } from '../state/dom.js';
import { state } from '../state/store.js';
import { OverlayStack } from './overlay-stack.js';
import { showConfirm } from './dialogs.js';

/** @type {ServiceWorkerRegistration | null} */
let registration = null;
let initialized = false;
let checking = false;
let lastCheckAt = 0;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let checkTimer;
/** @type {{ worker: ServiceWorker, search: string, timer: ReturnType<typeof setTimeout> } | null} */
let activation = null;

/** @param {string} text */
function setUpdateLiveRegion(text) {
    const live = dom.updateNotice?.querySelector('[role="status"]');
    if (live && live.textContent !== text) live.textContent = text;
}

function showUpdateNotice(message = t('ui.update.available')) {
    if (activation) return;
    const text = dom.updateNoticeText;
    if (text && text.textContent !== message) text.textContent = message;
    setUpdateLiveRegion(message);
    dom.updateNotice?.classList.remove('hidden');
}

function finishActivation() {
    const finished = activation;
    if (!finished) return null;
    clearTimeout(finished.timer);
    activation = null;
    if (dom.updateReloadBtn) {
        dom.updateReloadBtn.disabled = false;
        dom.updateReloadBtn.removeAttribute('aria-busy');
    }
    return finished;
}

function canReloadPage() {
    return !state.editOpen && OverlayStack.isEmpty();
}

function currentSearch() {
    return dom.searchInput?.value ?? '';
}

/** @param {string} confirmedSearch */
function reloadIfSafe(confirmedSearch) {
    if (canReloadPage() && currentSearch() === confirmedSearch) {
        location.reload();
    } else {
        showUpdateNotice();
    }
}

/** @param {ServiceWorker} worker @param {string} search */
function applyUpdate(worker, search) {
    if (activation || !canReloadPage()) return;
    if (worker === navigator.serviceWorker.controller) {
        reloadIfSafe(search);
        return;
    }
    if (worker !== registration?.waiting) return;
    const failed = () => {
        finishActivation();
        showUpdateNotice(t('ui.update.incomplete.please.retry'));
    };
    activation = { worker, search, timer: setTimeout(failed, CONFIG.TIMERS.SW_UPDATE_TIMEOUT) };
    if (dom.updateReloadBtn) {
        dom.updateReloadBtn.disabled = true;
        dom.updateReloadBtn.setAttribute('aria-busy', 'true');
        const updatingText = t('ui.updating');
        if (dom.updateNoticeText) dom.updateNoticeText.textContent = updatingText;
        setUpdateLiveRegion(updatingText);
    }
    try { worker.postMessage({ type: ACTIVATE_UPDATE }); }
    catch { failed(); }
}

/**
 * @param {ServiceWorkerRegistration} reg
 */
function watchRegistration(reg) {
    registration = reg;
    const inspectWaiting = () => {
        if (reg.waiting && navigator.serviceWorker.controller) showUpdateNotice();
    };
    const watchInstalling = () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
            if (worker.state === 'installed') inspectWaiting();
        });
    };
    reg.addEventListener('updatefound', watchInstalling);
    watchInstalling();
    inspectWaiting();
}

// 唤醒与定时检查共用节流；失败不清缓存，联网后可立即重试。
export async function checkServiceWorkerUpdate(force = false) {
    if (!registration || checking || document.hidden) return;
    if (registration.waiting && navigator.serviceWorker.controller) showUpdateNotice();
    if (!force && Date.now() - lastCheckAt < CONFIG.TIMERS.SW_UPDATE_CHECK_INTERVAL) return;
    clearTimeout(checkTimer);
    checking = true;
    lastCheckAt = Date.now();
    try { await registration.update(); } catch {}
    finally {
        checking = false;
        const remaining = CONFIG.TIMERS.SW_UPDATE_CHECK_INTERVAL - (Date.now() - lastCheckAt);
        checkTimer = setTimeout(() => checkServiceWorkerUpdate(true), Math.max(0, remaining));
    }
}

export function initServiceWorkerUpdates() {
    if (typeof window !== 'undefined' && window.__GLASS_EXTENSION__) return;
    if (initialized || !('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
    initialized = true;
    const initialController = navigator.serviceWorker.controller;
    let previousController = initialController;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        const controller = navigator.serviceWorker.controller;
        if (!controller || controller === previousController) return;
        const hadController = !!previousController;
        previousController = controller;
        const finished = finishActivation();
        if (finished?.worker === controller) {
            reloadIfSafe(finished.search);
        } else if (hadController || finished) {
            showUpdateNotice();
        }
    });
    function currentTarget() {
        const controller = navigator.serviceWorker.controller;
        return registration?.waiting ?? (controller !== initialController ? controller : null);
    }

    function confirmUpdate(replaced = false) {
        if (activation || !canReloadPage()) return;
        const target = currentTarget();
        if (!target) return;
        const search = currentSearch();
        const sep = getLocale() === 'zh-CN' ? '' : ' ';
        const message = t('ui.reload.to.use.the.new.version') +
            (search ? sep + t('ui.your.current.search.will.be.cleared') : '');
        showConfirm(message, () => {
            const latest = currentTarget();
            if (!latest) showUpdateNotice(t('ui.update.incomplete.please.retry'));
            else if (latest !== target) confirmUpdate(true);
            else applyUpdate(target, search);
        }, replaced ? t('ui.update.replaced') : t('ui.new.version.ready'), {
            triggerEl: dom.updateReloadBtn, okText: t('ui.update.now'), tone: 'neutral', cancelText: t('ui.later')
        });
    }
    dom.updateReloadBtn?.addEventListener('click', () => confirmUpdate());
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
        watchRegistration(reg);
        checkServiceWorkerUpdate(true);
    }).catch(() => {});
    window.addEventListener('online', () => checkServiceWorkerUpdate(true));
}
