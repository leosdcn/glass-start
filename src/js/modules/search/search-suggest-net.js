/** 网络搜索联想缓存与 JSONP/Fetch 请求传输。 */
import { getLocale } from '../../core/i18n.js';
import { CONFIG } from '../../config/constants.js';

/** @type {Map<string, { list: string[]; timestamp: number }>} */
const suggestCache = new Map();
const SUGGEST_CACHE_TTL = 60000;
const MAX_SUGGEST_CACHE_SIZE = 50;

/** @param {string} cacheKey @returns {string[] | null} */
export function getCachedNetworkSuggestions(cacheKey) {
    const entry = suggestCache.get(cacheKey);
    if (!entry) return null;
    if (Date.now() - entry.timestamp >= SUGGEST_CACHE_TTL) {
        suggestCache.delete(cacheKey);
        return null;
    }
    return entry.list;
}

/**
 * @param {string} cacheKey
 * @param {unknown} data
 * @returns {string[] | null}
 */
function parseAndCacheSuggestions(cacheKey, data) {
    if (!Array.isArray(data)) return null;
    const nested = Array.isArray(data[1]);
    if (nested && typeof data[0] !== 'string') return null;
    /** @type {unknown[]} */
    const list = nested ? data[1] : data.map(item => item?.phrase ?? item);
    const safeList = list.filter(/** @returns {item is string} */ item => typeof item === 'string' && item.trim().length > 0);
    if ((list.length && !safeList.length) || (!nested && list.length !== safeList.length)) {
        return null;
    }
    suggestCache.delete(cacheKey);
    if (suggestCache.size >= MAX_SUGGEST_CACHE_SIZE) {
        const oldest = suggestCache.keys().next().value;
        if (oldest) suggestCache.delete(oldest);
    }
    const cachedList = safeList.slice(0, CONFIG.SUGGEST.MAX_TOTAL_ITEMS);
    suggestCache.set(cacheKey, { list: cachedList, timestamp: Date.now() });
    return cachedList;
}

/**
 * 发起网络联想请求，返回取消清理函数。
 * @param {{
 *   engineKey: string,
 *   query: string,
 *   cacheKey: string,
 *   reqId: number,
 *   isCurrent: () => boolean,
 *   onSuccess: (list: string[]) => void,
 *   onFallback: () => void
 * }} options
 * @returns {() => void}
 */
export function startNetworkSuggestionRequest({ engineKey, query, cacheKey, reqId, isCurrent, onSuccess, onFallback }) {
    // 显式使用构建标记，让扩展产物裁掉 JSONP 的创建、注册和清理。
    const cbName = window.__GLASS_EXTENSION__ ? '' : `__glassSuggestCb_${reqId}`;
    const controller = window.__GLASS_EXTENSION__ || engineKey === 'wikipedia' ? new AbortController() : null;
    const script = !window.__GLASS_EXTENSION__ && !controller ? document.createElement('script') : null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timeoutTimer = null;

    const cleanup = () => {
        if (timeoutTimer !== null) {
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
        }
        controller?.abort();
        if (!window.__GLASS_EXTENSION__ && script) {
            delete /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (window))[cbName];
            script.onerror = null;
            script.remove();
        }
    };

    const handleSuggestFallback = () => {
        cleanup();
        if (isCurrent()) onFallback();
    };

    timeoutTimer = setTimeout(handleSuggestFallback, CONFIG.SUGGEST.JSONP_TIMEOUT);

    /** @param {any} data */
    const handleSuggestData = data => {
        if (!isCurrent()) {
            cleanup();
            return;
        }
        const cachedList = parseAndCacheSuggestions(cacheKey, data);
        if (!cachedList) {
            handleSuggestFallback();
            return;
        }
        cleanup();
        onSuccess(cachedList);
    };

    if (controller) {
        // 扩展使用域名权限读取 JSON，禁止把远程响应作为脚本执行。
        let url = `https://${getLocale() === 'en' ? 'en' : 'zh'}.wikipedia.org/w/api.php?action=opensearch&format=json&search=${encodeURIComponent(query)}&origin=*`;
        if (window.__GLASS_EXTENSION__) {
            if (engineKey === 'bing') url = `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(query)}`;
            else if (engineKey === 'google') url = `https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(query)}`;
        }
        fetch(url, {
            signal: controller.signal,
            credentials: 'omit'
        }).then(response => {
            if (!response.ok) throw new Error('Suggestion request failed');
            return response.json();
        }).then(handleSuggestData).catch(() => {
            if (!controller.signal.aborted) handleSuggestFallback();
        });
        return cleanup;
    }

    if (!window.__GLASS_EXTENSION__ && script) {
        /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (window))[cbName] = handleSuggestData;
        script.onerror = handleSuggestFallback;

        if (engineKey === 'bing') {
            script.src = `https://api.bing.com/osjson.aspx?query=${encodeURIComponent(query)}&JsonType=callback&JsonCallback=${cbName}`;
        } else if (engineKey === 'google') {
            script.src = `https://suggestqueries.google.com/complete/search?client=chrome&q=${encodeURIComponent(query)}&callback=${cbName}`;
        }

        document.body.appendChild(script);
    }

    return cleanup;
}
