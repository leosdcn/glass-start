import { t } from './i18n.js';
import { dom } from '../state/dom.js';
import { OverlayStack } from './overlay-stack.js';

/** @type {(() => void) | null} */
let activeConfirmCleanup = null;

/**
 * @param {string} message
 * @param {(() => void) | null | undefined} [onConfirm]
 * @param {string} [title]
 * @param {{triggerEl?: Element | null, okText?: string, tone?: string, cancelText?: string, signal?: AbortSignal}} [options]
 */
export function showConfirm(message, onConfirm, title = t('ui.confirm.reset.2'), {
    triggerEl = null, okText = '', tone, cancelText = t('ui.cancel'), signal
} = {}) {
    if (signal?.aborted) return;
    const modal = dom.confirmModal;
    const titleEl = dom.confirmTitle;
    const msgEl = dom.confirmMsg;
    const okBtn = dom.confirmOkBtn;
    const cancelBtn = dom.confirmCancelBtn;

    if (!modal || !okBtn || !cancelBtn || !msgEl) {
        if (window.confirm(message)) onConfirm?.();
        return;
    }

    activeConfirmCleanup?.();

    const isNotify = onConfirm == null;
    const effectiveTone = tone ?? (isNotify ? 'neutral' : 'danger');
    modal.classList.toggle('confirm-neutral', effectiveTone === 'neutral');
    if (effectiveTone === 'neutral') modal.removeAttribute('role');
    else modal.setAttribute('role', 'alertdialog');
    okBtn.textContent = isNotify ? t('ui.got.it') : (okText || t('ui.confirm'));
    cancelBtn.textContent = cancelText;
    cancelBtn.classList.remove('hidden');
    cancelBtn.classList.toggle('hidden', isNotify);

    if (titleEl) titleEl.textContent = title;
    msgEl.textContent = message;
    const confirmTriggerEl = triggerEl || (document.activeElement instanceof Element ? document.activeElement : null);
    const cleanup = () => {
        activeConfirmCleanup = null;
        OverlayStack.pop('confirmModal');
        okBtn.removeEventListener('click', handleOk);
        cancelBtn.removeEventListener('click', cleanup);
        signal?.removeEventListener('abort', cleanup);
    };

    function handleOk() { cleanup(); onConfirm?.(); }

    if (!OverlayStack.push('confirmModal', cleanup, confirmTriggerEl)) return;
    okBtn.addEventListener('click', handleOk);
    cancelBtn.addEventListener('click', cleanup);
    signal?.addEventListener('abort', cleanup, { once: true });
    activeConfirmCleanup = cleanup;
}
