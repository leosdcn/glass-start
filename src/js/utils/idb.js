/**
 * IndexedDB 壁纸持久化存储
 */
import { CONFIG } from '../config/constants.js';

/** @type {IDBDatabase | null} */
let activeDb = null;
/** @type {Promise<IDBDatabase | null> | null} */
let openingPromise = null;

/** @returns {Promise<IDBDatabase | null>} */
function getDB() {
    if (activeDb) return Promise.resolve(activeDb);
    if (openingPromise) return openingPromise;
    if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);

    try {
        const req = indexedDB.open(CONFIG.IDB.DB_NAME, CONFIG.IDB.VERSION);
        openingPromise = new Promise(resolve => {
            let cancelled = false;
            req.onupgradeneeded = e => {
                const openReq = /** @type {IDBOpenDBRequest} */ (e.target);
                const db = openReq.result;
                if (!db.objectStoreNames.contains(CONFIG.IDB.STORES.WALLPAPERS)) {
                    db.createObjectStore(CONFIG.IDB.STORES.WALLPAPERS);
                }
            };
            req.onsuccess = () => {
                const db = req.result;
                if (cancelled) {
                    try { db.close(); } catch {}
                    return;
                }
                activeDb = db;
                db.onversionchange = () => {
                    try { db.close(); } catch {}
                    if (activeDb === db) activeDb = null;
                };
                db.onclose = () => {
                    if (activeDb === db) activeDb = null;
                };
                openingPromise = null;
                resolve(db);
            };
            req.onblocked = req.onerror = e => {
                e?.preventDefault?.();
                if (cancelled) return;
                cancelled = true;
                openingPromise = null;
                resolve(null);
            };
        });
    } catch {
        return Promise.resolve(null);
    }
    return openingPromise;
}

function resetDB() {
    if (activeDb) {
        try { activeDb.close(); } catch {}
        activeDb = null;
    }
}

/** @returns {Promise<{wallpaper: string|null, bg: number}|null>} */
export async function getWallpaperSelectionDB() {
    try {
        const db = await getDB();
        if (!db) return null;
        return await new Promise(resolve => {
            const tx = db.transaction(CONFIG.IDB.STORES.WALLPAPERS, 'readonly');
            const req = tx.objectStore(CONFIG.IDB.STORES.WALLPAPERS).get(CONFIG.IDB.KEYS.SELECTION);
            req.onsuccess = () => {
                const value = req.result;
                resolve(value && Number.isInteger(value.bg) && value.bg >= 0 &&
                    (value.wallpaper === null || typeof value.wallpaper === 'string') ? value : null);
            };
            const handleError = (/** @type {Event} */ e) => {
                e?.preventDefault?.();
                resolve(null);
            };
            req.onerror = handleError;
            tx.onabort = handleError;
        });
    } catch {
        resetDB();
        return null;
    }
}

// 请求成功不等于事务提交成功，等待 complete。
/** @param {{ wallpaper: string | null; bg: number }} selection */
export async function setWallpaperSelectionDB(selection) {
    try {
        const db = await getDB();
        if (!db) return false;
        return await new Promise(resolve => {
            const tx = db.transaction(CONFIG.IDB.STORES.WALLPAPERS, 'readwrite');
            tx.oncomplete = () => resolve(true);
            const handleFailure = (/** @type {Event} */ e) => {
                e?.preventDefault?.();
                resolve(false);
            };
            tx.onabort = handleFailure;
            tx.onerror = handleFailure;
            try { tx.objectStore(CONFIG.IDB.STORES.WALLPAPERS).put(selection, CONFIG.IDB.KEYS.SELECTION); }
            catch { tx.abort(); resolve(false); }
        });
    } catch {
        resetDB();
        return false;
    }
}
