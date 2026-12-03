import { LANGUAGE_KEY, SUPPORTED_LANGUAGES, I18N_PENDING_TIMEOUT_MS } from '../config/language.js';

/** @param {unknown} preference @param {readonly unknown[]} [languages] */
export function resolveLocale(preference, languages) {
    if (typeof preference === 'string' && SUPPORTED_LANGUAGES.includes(preference)) return preference;
    if (Array.isArray(languages)) {
        for (const language of languages) {
            if (typeof language !== 'string' || !language) continue;
            const lower = language.toLowerCase();
            const exact = SUPPORTED_LANGUAGES.find(locale => locale.toLowerCase() === lower);
            if (exact) return exact;
            const base = lower.split('-')[0];
            const match = SUPPORTED_LANGUAGES.find(locale => locale.split('-')[0].toLowerCase() === base);
            if (match) return match;
        }
    }
    return 'en';
}

export function getLanguagePreference() {
    try {
        const value = JSON.parse(localStorage.getItem(LANGUAGE_KEY) || '"auto"');
        return typeof value === 'string' && SUPPORTED_LANGUAGES.includes(value) ? value : 'auto';
    } catch { return 'auto'; }
}

export function getLocale() {
    return typeof window !== 'undefined' && window.__GLASS_I18N__ ? window.__GLASS_I18N__.locale : 'zh-CN';
}

/** @type {Map<string, Intl.PluralRules>} */
const pluralRulesByLocale = new Map();

/** @param {string} key @param {Record<string, string | number>} [params] */
export function t(key, params) {
    if (/^cache\.(title|description|action)$/.test(key)) {
        key = `cache.${typeof window !== 'undefined' && window.__GLASS_EXTENSION__ ? 'extension' : 'web'}.${key.slice(6)}`;
    }
    const context = typeof window !== 'undefined' ? window.__GLASS_I18N__ : undefined;
    let message = context?.messages?.[context.locale]?.[key] ?? context?.messages?.en?.[key] ?? key;
    if (typeof message !== 'string') {
        const locale = context?.locale ?? 'zh-CN';
        let rules = pluralRulesByLocale.get(locale);
        if (!rules) {
            rules = new Intl.PluralRules(locale);
            pluralRulesByLocale.set(locale, rules);
        }
        const category = rules.select(typeof params?.count === 'number' ? params.count : 0);
        message = (message && (message[category] || message.other)) || key;
    }
    const text = String(message);
    return params ? text.replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(params, name) ? String(params[name]) : match) : text;
}

/** @param {ParentNode} [root] */
export function applyTranslations(root = document) {
    root.querySelectorAll('[data-i18n]').forEach(el => {
        el.textContent = t(el.getAttribute('data-i18n') || '');
    });
    for (const attribute of ['placeholder', 'title', 'aria-label', 'alt', 'content']) {
        root.querySelectorAll(`[data-i18n-${attribute}]`).forEach(el => {
            el.setAttribute(attribute, t(el.getAttribute(`data-i18n-${attribute}`) || ''));
        });
    }
}

const clockDateFormat = /** @type {const} */ ({ month: 'long', day: 'numeric', weekday: 'long' });
/** @type {Map<string, Intl.DateTimeFormat>} */
const calendarFormatters = new Map();

/** @param {Date} date @param {Intl.DateTimeFormatOptions} [options] */
export function formatDate(date, options = clockDateFormat) {
    const locale = getLocale();
    let formatter;
    if (options === clockDateFormat || (Object.keys(options).length === 1 && options.weekday === 'short')) {
        // 缓存 UTC 格式器，仍按每次调用时的系统时区取得年月日。
        const day = new Date(0);
        day.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());
        if (Number.isFinite(day.getTime())) {
            date = day;
            const key = `${locale}:${options.weekday}`;
            formatter = calendarFormatters.get(key);
            if (!formatter) {
                formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
                calendarFormatters.set(key, formatter);
            }
        }
    }
    formatter ??= new Intl.DateTimeFormat(locale, options);
    if (locale === 'zh-CN' && options.month && options.day && options.weekday) {
        return formatter.formatToParts(date).map(part => part.type === 'weekday' ? ` ${part.value}` : part.value).join('');
    }
    return formatter.format(date);
}

/** Called once by the build-generated blocking head script. Dictionaries are not imported by app.js.
 * @param {Record<string, Record<string, import('../types').TranslationMessage>>} messages
 */
export function initializeI18n(messages) {
    const locale = resolveLocale(getLanguagePreference(), navigator.languages?.length ? navigator.languages : [navigator.language]);
    window.__GLASS_I18N__ = { locale, messages, t, applyTranslations, formatDate };
    document.documentElement.lang = locale;
    document.documentElement.dir = 'ltr';
    if (locale !== 'zh-CN') {
        document.documentElement.dataset.i18nPending = '';
        window.__GLASS_I18N__.pendingTimer = setTimeout(() => {
            delete document.documentElement.dataset.i18nPending;
        }, I18N_PENDING_TIMEOUT_MS);
    }
}
