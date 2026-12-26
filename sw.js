/**
 * 核心、外部图标与同源图片分池缓存，图标和图片按容量限额淘汰。
 * 核心安装校验构建指纹；新版等待用户确认或旧客户端退出后激活。
 * 外部图标允许 opaque 响应入池，无法读取其正文进行校验。
 */
import { ACTIVATE_UPDATE, FAVICON_CACHE, IMAGE_CACHE_PREFIX, scopedCachePrefix, isScopedCache } from './src/js/utils/offline-cache.js';

import { appScriptPath, buildFromScriptPath, legacyBuildId, cacheBuildTime, htmlFingerprint, scriptFingerprint,
    BUILD_FINGERPRINT_PREFIX_BYTES } from './src/js/utils/build-identity.js';

/** @typedef {ServiceWorkerGlobalScope & typeof globalThis} ServiceWorkerContext */

// 缓存池定义（打包 build.cjs 时自动替换 CORE_CACHE 为时间戳版本）
const CORE_CACHE = 'app-core-v1786255428688';
const SCOPE_URL = /** @type {ServiceWorkerContext} */ (self).registration.scope;
const SCOPE = new URL(SCOPE_URL);
const CACHE_PREFIX = scopedCachePrefix(SCOPE.pathname);
const CORE_STORAGE = CACHE_PREFIX + CORE_CACHE;
const IMAGE_PREFIX = CACHE_PREFIX + IMAGE_CACHE_PREFIX;
const IMG_CACHE = IMAGE_PREFIX + CORE_CACHE;
const CONTENT_IMAGES = IMAGE_PREFIX + 'content-v1';
const CORE_PREFIX = CACHE_PREFIX + 'app-core-';
const DOCUMENT_ASSET = './';
const APP_ASSET = `./${appScriptPath(CORE_CACHE)}`;
const ACTIVATED_CORE = new URL('./.glass-core-activated', SCOPE_URL).href;
const CORE_PREDECESSORS = new URL('./.glass-core-predecessors', SCOPE_URL).href;
const LEGACY_APP = new URL('./app.js', SCOPE_URL).href;

// 图标与图片容量上限配置
const MAX_FAVICON_ENTRIES = 120;
const MAX_IMG_ENTRIES = 200;
const FAVICON_TIMEOUT_MS = 7000;

// CacheStorage 不会合并同时未命中的请求；多标签或多个图片节点可能重复下载。
/** @type {Map<string, Promise<Response>>} */
const pendingImageResponses = new Map();

/**
 * @param {FetchEvent} event
 * @param {(waitForCache: (task: Promise<unknown>) => void) => Promise<Response>} loadResponse
 */
function shareImageResponse(event, loadResponse) {
    const request = event.request;
    // 保留请求模式、凭据及响应变体的边界，不将同 URL 的不同请求混在一起。
    const key = JSON.stringify([request.url, request.mode, request.credentials, request.cache,
        request.redirect, request.referrer, request.referrerPolicy, request.integrity,
        request.destination, [...request.headers]]);
    let pending = pendingImageResponses.get(key);
    if (!pending) {
        /** @type {Promise<unknown>[]} */
        const cacheTasks = [];
        /** @param {Promise<unknown>} task */
        const waitForCache = task => {
            cacheTasks.push(task);
        };
        pending = Promise.resolve().then(() => loadResponse(waitForCache));
        pendingImageResponses.set(key, pending);
        // 响应可以先返回；写缓存完成前继续合并请求，避免写入窗口重复下载。
        event.waitUntil(pending.catch(() => {}).then(async () => {
            // 写入完成后可能再排入淘汰任务。
            while (cacheTasks.length) await Promise.allSettled(cacheTasks.splice(0));
        }).finally(() => {
            if (pendingImageResponses.get(key) === pending) pendingImageResponses.delete(key);
        }));
    }
    // Response 的正文只能消费一次，每个调用者获得独立副本。
    return pending.then(response => response.clone());
}

// 核心预缓存静态资源列表
const CORE_ASSETS = [DOCUMENT_ASSET, APP_ASSET];
const DEFAULT_WALLPAPER = './wallpapers/bg1.avif';
const DEFAULT_WALLPAPER_URL = new URL(DEFAULT_WALLPAPER, SCOPE_URL).href;
const IMAGE_BUILD = /^image-builds\/[0-9a-f]{24}\/(icons\/[\w.-]+\.png|wallpapers\/[\w.-]+\.avif)$/;

/** @param {URL} url */
function scopedPath(url) {
    return url.origin === SCOPE.origin && url.pathname.startsWith(SCOPE.pathname)
        ? url.pathname.slice(SCOPE.pathname.length) : null;
}

/** @param {string | null} path */
function isAppDocument(path) {
    return path === '' || path === 'index.html';
}

/** @type {Map<string, { dirty: boolean, task: Promise<void> }>} */
const pendingPrunes = new Map();

// CacheStorage 超限时按 FIFO 删除最旧条目；同一缓存池并发写入时微任务合并，避免冗余 keys() 扫描。
/** @param {Cache} cache @param {number} maxEntries @param {string} key */
function pruneCache(cache, maxEntries, key) {
    const pending = pendingPrunes.get(key);
    if (pending) {
        pending.dirty = true;
        return pending.task;
    }
    const state = { dirty: true, task: Promise.resolve() };
    state.task = (async () => {
        try {
            await Promise.resolve();
            while (state.dirty) {
                state.dirty = false;
                const keys = await cache.keys();
                if (keys.length > maxEntries) {
                    const toDelete = keys.slice(0, keys.length - maxEntries);
                    await Promise.all(toDelete.map(k => cache.delete(k)));
                }
            }
        } catch {} finally {
            pendingPrunes.delete(key);
        }
    })();
    pendingPrunes.set(key, state);
    return state.task;
}

function make503Response() {
    return new Response('离线且无本地缓存 / Offline and not cached', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
}

// 每个构建只接收属于自己的文档和脚本。
/** @param {Cache} cache */
async function validateCoreCache(cache) {
    for (const asset of CORE_ASSETS) {
        if (!await validCoreResponse(asset, await cache.match(asset))) {
            throw new Error('Missing or invalid core asset: ' + asset);
        }
    }
}

/** @param {Response | undefined} response */
function isImageResponse(response) {
    return !!response?.ok && /^image\//i.test(response.headers.get('content-type') ?? '');
}

/** @param {Response | undefined} response */
async function isManifestResponse(response) {
    if (!response?.ok || !/^application\/(manifest\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) return false;
    try {
        const data = await response.clone().json();
        return !!data && typeof data === 'object' && !Array.isArray(data);
    } catch {
        return false;
    }
}

/** @param {string} asset @param {Response | undefined} response */
function validCoreResponse(asset, response) {
    return validBuildPrefix(response?.clone(), CORE_CACHE, asset === APP_ASSET ? scriptFingerprint : htmlFingerprint);
}

/** @param {Response | undefined} response @param {string} version
 * @param {(prefix: string) => string | undefined} [readFingerprint] */
async function validBuildPrefix(response, version, readFingerprint = scriptFingerprint) {
    if (!response?.ok || !response.body) return false;
    // 构建把 HTML 和 JS 的版本标记写在开头，校验不等待完整正文。
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let remaining = BUILD_FINGERPRINT_PREFIX_BYTES;
    let prefix = '';
    try {
        while (remaining > 0) {
            const { value, done } = await reader.read();
            if (done) break;
            prefix += decoder.decode(value.subarray(0, remaining), { stream: true });
            remaining -= value.length;
            const fingerprint = readFingerprint(prefix);
            if (fingerprint !== undefined) return fingerprint === version;
        }
        prefix += decoder.decode();
        return readFingerprint(prefix) === version;
    } finally {
        // 响应的另一分支可能仍未读取，取消不能阻塞返回。
        void reader.cancel().catch(() => {});
    }
}

/** @param {Cache} cache @param {string} asset @param {RequestCache} cacheMode */
async function cacheCoreAsset(cache, asset, cacheMode) {
    const url = new URL(asset, SCOPE_URL);
    let response = await fetch(new Request(url, { cache: cacheMode }));
    let valid = await validCoreResponse(asset, response);
    if (!valid && cacheMode !== 'reload') {
        // 指纹失配或命中缓存的错误响应时，绕过 HTTP 缓存重试一次。
        response = await fetch(new Request(url, { cache: 'reload' }));
        valid = await validCoreResponse(asset, response);
    }
    if (!valid) throw new Error('Invalid core asset: ' + asset);
    await cache.put(asset, response);
}

/** @type {Promise<void> | null} */
let pendingCoreRepair = null;

// 同一 Worker 的并发入口共用修复，失败后也释放任务以便重试。
/** @param {Cache} cache */
function repairCoreCache(cache) {
    return pendingCoreRepair ??= (async () => {
        for (const asset of CORE_ASSETS) {
            if (await validCoreResponse(asset, await cache.match(asset))) continue;
            await cacheCoreAsset(cache, asset, 'reload');
        }
    })().finally(() => { pendingCoreRepair = null; });
}

// 当前版本已不可补齐时返回独立恢复页，避免把新脚本交给旧 HTML。
// 用户点击后安装并校验新版，控制器切换完成才重载；失败或离线可重试。
function recoveryResponse() {
    const script = `document.querySelector('button').onclick=async function(){
        this.disabled=true;const status=document.querySelector('p');
        try{
            const repaired=await fetch(location.href,{cache:'reload'}).then(response=>response.ok,()=>false);
            if(repaired){location.reload();return}
            const reg=await navigator.serviceWorker.getRegistration();
            await reg.update();
            const worker=reg.installing;
            if(worker&&!['installed','redundant'].includes(worker.state))await new Promise(resolve=>{
                worker.addEventListener('statechange',()=>{if(['installed','redundant'].includes(worker.state))resolve()});
            });
            if(!reg.waiting)throw Error('新版暂不可用');
            const activated=new Promise((resolve,reject)=>{
                const timer=setTimeout(()=>{navigator.serviceWorker.removeEventListener('controllerchange',changed);reject(Error('修复超时'))},15000);
                function changed(){clearTimeout(timer);resolve()}
                navigator.serviceWorker.addEventListener('controllerchange',changed,{once:true});
            });
            reg.waiting.postMessage({type:'${ACTIVATE_UPDATE}'});
            await activated;location.reload();
        }catch(error){status.textContent='暂时无法修复，请恢复网络后重试。 / Unable to repair. Please reconnect and retry.';this.disabled=false}
    };`;
    return new Response('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>修复本地缓存 / Repair Local Cache</title><body><h1>本地应用缓存不完整 / Local cache is incomplete</h1><p>请连接网络，修复后重新加载。已保存的设置会保留。<br>Please connect to the internet and repair. Saved settings will be kept.</p><button type="button">修复并重新加载 / Repair and Reload</button><script nonce="glass-recovery">' + script + '</script></body></html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'self'; script-src 'nonce-glass-recovery'; worker-src 'self'; object-src 'none'; base-uri 'none'" }
    });
}

// 核心失败必须拒绝 install；等待所有请求结束再删除残缺池，防止迟到写入。
/** @type {ServiceWorkerContext} */ (self).addEventListener('install', e => {
    e.waitUntil((async () => {
        try {
            // 安装任务按注册串行。记录先于本次安装的池，供日后接管时回收。
            const predecessors = (await caches.keys()).filter(key => isScopedCache(key, CORE_PREFIX) && key !== CORE_STORAGE);
            const cache = await caches.open(CORE_STORAGE);
            // 文档条件重验证，带构建指纹的脚本可复用 HTTP 缓存。
            const results = await Promise.allSettled(CORE_ASSETS.map(asset =>
                cacheCoreAsset(cache, asset, asset === DOCUMENT_ASSET ? 'no-cache' : 'default')));
            const failure = results.find(result => result.status === 'rejected');
            if (failure) throw failure.reason;
            await cache.put(CORE_PREDECESSORS, Response.json(predecessors));
            // 同指纹的默认壁纸可直接从前版复制。缺图仍允许安装并离线启动。
            try {
                const versioned = IMAGE_BUILD.test(scopedPath(new URL(DEFAULT_WALLPAPER_URL)) ?? '');
                if (versioned) {
                    for (const cacheName of predecessors) {
                        const previous = await caches.match(DEFAULT_WALLPAPER_URL, { cacheName });
                        if (previous && isImageResponse(previous)) {
                            await cache.put(DEFAULT_WALLPAPER, previous);
                            return;
                        }
                    }
                }
                const wallpaper = await fetch(new Request(DEFAULT_WALLPAPER, {
                    cache: versioned ? 'default' : 'no-cache', signal: AbortSignal.timeout(FAVICON_TIMEOUT_MS)
                }));
                if (isImageResponse(wallpaper)) await cache.put(DEFAULT_WALLPAPER, wallpaper);
            } catch {}
        } catch (error) {
            await caches.delete(CORE_STORAGE);
            throw error;
        }
        // 默认保持 waiting；只有用户确认更新才提前激活。
    })());
});

// 用户确认后允许提前激活；不 claim 未受控页面，避免旧 HTML 混用新脚本。
/** @type {ServiceWorkerContext} */ (self).addEventListener('activate', e => e.waitUntil((async () => {
    const cache = await caches.open(CORE_STORAGE);
    await validateCoreCache(cache);
    await caches.open(IMG_CACHE);
    const keys = await caches.keys();
    const otherImages = keys.filter(key => isScopedCache(key, IMAGE_PREFIX) && key !== IMG_CACHE && key !== CONTENT_IMAGES);
    const previousImages = otherImages
        .sort((a, b) => cacheBuildTime(b) - cacheBuildTime(a))[0];
    const rawPredecessors = await (await cache.match(CORE_PREDECESSORS))?.json().catch(() => null);
    const predecessors = new Set(Array.isArray(rawPredecessors) ? rawPredecessors : []);
    // 只回收本次安装前已存在的池，下一次安装即使先进入 waiting 也不在本次回收范围。
    const candidates = keys.filter(key => predecessors.has(key) && isScopedCache(key, CORE_PREFIX))
        .sort((a, b) => cacheBuildTime(b) - cacheBuildTime(a));
    const markers = await Promise.all(candidates.map(cacheName => caches.match(ACTIVATED_CORE, { cacheName })));
    const previous = candidates[markers.findIndex(Boolean)];
    // 迁移时保留仍可能被旧 HTML 引用的旧入口。
    const legacy = previous ? [] : await Promise.all(candidates.map(cacheName => caches.match(LEGACY_APP, { cacheName })));
    const retiredCore = candidates.filter((key, index) => key !== previous && !legacy[index]);
    await cache.put(ACTIVATED_CORE, new Response(''));
    const retiredImages = otherImages.filter(key => key !== previousImages);
    /** @type {Promise<unknown>[]} */
    const cleanup = [...retiredCore, ...retiredImages].map(key => caches.delete(key));
    if (keys.includes(FAVICON_CACHE)) {
        cleanup.push(caches.open(FAVICON_CACHE).then(favicons =>
            pruneCache(favicons, MAX_FAVICON_ENTRIES, FAVICON_CACHE)));
    }
    await Promise.allSettled(cleanup);
})()));

// 仅接受同源窗口的确认；重新校验已下载资源后再跳过等待。
/** @type {ServiceWorkerContext} */ (self).addEventListener('message', e => {
    const client = /** @type {Client | null} */ (e.source);
    if (e.data?.type !== ACTIVATE_UPDATE || client?.type !== 'window' ||
        !isAppDocument(scopedPath(new URL(client.url)))) return;
    e.waitUntil((async () => {
        await repairCoreCache(await caches.open(CORE_STORAGE));
        await /** @type {ServiceWorkerContext} */ (self).skipWaiting();
    })());
});

// 仅在网络失败时读取上一版图片，避免在线更新继续使用旧内容。
/** @param {Request} request */
async function previousImageResponse(request) {
    const keys = await caches.keys();
    const original = IMAGE_BUILD.exec(scopedPath(new URL(request.url)) ?? '')?.[1];
    const pools = keys.filter(key => isScopedCache(key, IMAGE_PREFIX) && key !== IMG_CACHE && key !== CONTENT_IMAGES)
        .sort((a, b) => cacheBuildTime(b) - cacheBuildTime(a));
    if (original) pools.unshift(CONTENT_IMAGES);
    if (request.url === DEFAULT_WALLPAPER_URL) {
        pools.push(...keys.filter(key => isScopedCache(key, CORE_PREFIX) && key !== CORE_STORAGE)
            .sort((a, b) => cacheBuildTime(b) - cacheBuildTime(a)));
    }
    for (const key of pools) {
        const cache = await caches.open(key);
        if (key !== CONTENT_IMAGES) {
            const cached = await cache.match(original ? new URL(original, SCOPE_URL).href : request);
            if (cached && isImageResponse(cached)) return cached;
        }
        // 旧指纹只用于本次响应，不能写到新指纹下，否则联网后仍会命中旧图。
        if (original && (key === CONTENT_IMAGES || key.startsWith(CORE_PREFIX))) {
            const entries = await cache.keys();
            for (let i = entries.length - 1; i >= 0; i--) {
                const entry = entries[i];
                if (IMAGE_BUILD.exec(scopedPath(new URL(entry.url)) ?? '')?.[1] !== original) continue;
                const cached = await cache.match(entry);
                if (cached && isImageResponse(cached)) return cached;
            }
        }
    }
    return null;
}

/** @param {Cache} cache @param {Request} request @param {Response} response @param {number} maxEntries @param {string} cacheKey @param {(p: Promise<void>) => void} waitForCache */
async function putWithQuotaRetry(cache, request, response, maxEntries, cacheKey, waitForCache) {
    try {
        await cache.put(request, response.clone());
    } catch (putErr) {
        if (putErr instanceof DOMException && putErr.name === 'QuotaExceededError') {
            try {
                const keys = await cache.keys();
                const purgeCount = Math.max(10, Math.floor(keys.length * 0.25), keys.length - maxEntries + 1);
                await Promise.all(keys.slice(0, purgeCount).map(k => cache.delete(k)));
                await cache.put(request, response.clone());
            } catch {}
        }
    } finally {
        waitForCache(pruneCache(cache, maxEntries, cacheKey));
    }
}

/** @param {Request} req */
function fetchableRequest(req) {
    return req.mode === 'navigate' ? req.url : req;
}

// 拦截 Fetch 请求阶段
/** @type {ServiceWorkerContext} */ (self).addEventListener('fetch', e => {
    if (e.request.method !== 'GET') return;

    const urlObj = new URL(e.request.url);
    const path = scopedPath(urlObj);
    const versionedImage = path !== null && !urlObj.search && IMAGE_BUILD.test(path);
    const isImgAsset = versionedImage || path !== null && (path === 'favicon.ico' || path === 'apple-touch-icon.png' ||
        (/^(icons|wallpapers)\//.test(path) && /\.(ico|png|jpe?g|svg|webp|avif)$/i.test(path)));
    const isFaviconDomain = urlObj.origin === 'https://a.favicon.im'
        || (urlObj.origin === 'https://www.google.com' && urlObj.pathname === '/s2/favicons');

    // 1. 主文档版本隔离 Cache-First；缓存命中不重验证，新版通过 worker 生命周期换代
    if (isAppDocument(path)) {
        // 部署目录和 index.html 共用一份文档，两个入口的相对资源路径相同。
        e.respondWith(
            caches.open(CORE_STORAGE).then(async cache => {
                try {
                    const [document, script] = await Promise.all([cache.match(DOCUMENT_ASSET), cache.match(APP_ASSET)]);
                    if (document && await validCoreResponse(DOCUMENT_ASSET, document) && await validBuildPrefix(script, CORE_CACHE)) {
                        return document;
                    }
                    await repairCoreCache(cache);
                    return (await cache.match(DOCUMENT_ASSET)) || make503Response();
                } catch {
                    return recoveryResponse();
                }
            })
        );
        return;
    }

    // 2. manifest.json 使用同源 Stale-While-Revalidate。
    if (path === 'manifest.json') {
        const asset = './manifest.json';
        e.respondWith(
            caches.open(CORE_STORAGE).then(async cache => {
                const cachedRes = await cache.match(asset);
                const fetchPromise = fetch(new Request(fetchableRequest(e.request), { cache: 'no-cache' })).then(async netRes => {
                    if (await isManifestResponse(netRes)) await cache.put(asset, netRes.clone()).catch(() => {});
                    else if (netRes.ok) return null;
                    return netRes;
                }).catch(() => null);

                if (cachedRes && await isManifestResponse(cachedRes)) {
                    e.waitUntil(fetchPromise);
                    return cachedRes;
                }

                return await fetchPromise || make503Response();
            })
        );
        return;
    }

    // 已解析的旧 HTML 即使被新版 Worker 接管，仍只会收到自己引用的构建。
    const legacyVersion = path === 'app.js' ? legacyBuildId(urlObj.searchParams.get('v')) : undefined;
    const scriptVersion = buildFromScriptPath(path);
    const requestedVersion = scriptVersion ?? legacyVersion;
    if (requestedVersion) {
        e.respondWith((async () => {
            const asset = scriptVersion ? `./${path}` : './app.js';
            const cacheName = CACHE_PREFIX + requestedVersion;
            try {
                const cached = await caches.match(new URL(asset, SCOPE_URL), { cacheName });
                if (cached) {
                    if (await validBuildPrefix(cached.clone(), requestedVersion)) return cached;
                    void cached.body?.cancel().catch(() => {});
                }
                if (!scriptVersion) return make503Response();
                const response = await fetch(cached ? fetchableRequest(e.request) : e.request, cached ? { cache: 'reload' } : undefined);
                if (!await validBuildPrefix(response.clone(), requestedVersion)) {
                    return make503Response();
                }
                if (requestedVersion === CORE_CACHE) {
                    const cache = await caches.open(CORE_STORAGE);
                    await cache.put(asset, response.clone()).catch(() => {});
                }
                return response;
            } catch {
                return make503Response();
            }
        })());
        return;
    }

    // 跨域图标缓存优先，未命中时使用带超时的网络请求。
    if (isFaviconDomain) {
        e.respondWith((async () => {
            const client = e.clientId ? await /** @type {ServiceWorkerContext} */ (self).clients.get(e.clientId) : null;
            if (!client || !isAppDocument(scopedPath(new URL(client.url)))) return fetch(e.request);
            return shareImageResponse(e, waitForCache => caches.open(FAVICON_CACHE).then(async cache => {
                const cached = await cache.match(e.request);
                if (cached) return cached;

                const fetchWithTimeout = async () => {
                    const controller = new AbortController();
                    const timeoutId = setTimeout(() => controller.abort(), FAVICON_TIMEOUT_MS);
                    try {
                        const netRes = await fetch(e.request, { cache: 'no-cache', signal: controller.signal });
                        if (isImageResponse(netRes) || netRes.type === 'opaque') {
                            await putWithQuotaRetry(cache, e.request, netRes, MAX_FAVICON_ENTRIES, FAVICON_CACHE, waitForCache);
                            return netRes;
                        }
                    } catch {} finally {
                        clearTimeout(timeoutId);
                    }
                    return null;
                };

                const netRes = await fetchWithTimeout();
                return netRes || new Response('', { status: 404, statusText: 'Favicon Unavailable' });
            }));
        })());
        return;
    }

    // 5. 指纹图片按完整 URL 跨版本复用。固定路径仍按构建分池并绕过旧 HTTP 缓存。
    if (isImgAsset) {
        const imageCache = versionedImage ? CONTENT_IMAGES : IMG_CACHE;
        e.respondWith(
            shareImageResponse(e, waitForCache => caches.open(imageCache).then(async cache => {
                const cached = await cache.match(e.request);
                if (cached && isImageResponse(cached)) return cached;
                // 核心缓存只预存默认壁纸，其余图片无需再查一次。
                if (e.request.url === DEFAULT_WALLPAPER_URL) {
                    const precached = await caches.match(e.request, { cacheName: CORE_STORAGE });
                    if (precached && isImageResponse(precached)) return precached;
                }
                try {
                    // 单个消费者取消不能中止其他消费者共用的下载。
                    const res = await fetch(new Request(fetchableRequest(e.request), { cache: versionedImage ? 'default' : 'reload', signal: new AbortController().signal }));
                    if (isImageResponse(res)) {
                        waitForCache(putWithQuotaRetry(cache, e.request, res, MAX_IMG_ENTRIES, imageCache, waitForCache));
                        return res;
                    }
                    if (!res.ok && res.status < 500) return res;
                    return (await previousImageResponse(e.request)) || (res.ok ? make503Response() : res);
                } catch {
                    return (await previousImageResponse(e.request)) || new Response('', { status: 404 });
                }
            }))
        );
        return;
    }
});
