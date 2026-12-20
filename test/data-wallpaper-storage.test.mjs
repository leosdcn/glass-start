import assert from 'node:assert/strict';
import { launchSession, waitFor } from './support/helpers.mjs';
import { test } from 'node:test';

test("选择提交、事务失败与会话隔离", async () => {
    const { server, chrome, send, evalJS } = await launchSession();
    try {
      await waitFor(evalJS, 'typeof commitWallpaperSelection === "function"');
      const result = await evalJS(`(async () => {
    const old = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=';
    const next = old.replace('image/png;', 'image/png;charset=utf-8;');
    localStorage.setItem(CONFIG.KEYS.BG, '3');
    const empty = await getWallpaperSelectionDB() === null;
    await restoreWallpaper();
    const restoredLegacy = state.bg === 3 && getCommittedWallpaperUrl() === backgrounds[3];
    await commitWallpaperSelection(old);
    await openEditModal();
    const put = IDBObjectStore.prototype.put;
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.put = function(...args) {
      const request = put.apply(this, args);
      request.addEventListener('success', () => request.transaction.abort());
      return request;
    };
    let writeFalse, commitFalse, unchanged, previewOnly, blocked;
    try {
      writeFalse = await setWallpaperSelectionDB({ wallpaper: next, bg: 0 }) === false;
      commitFalse = await commitWallpaperSelection(next) === false;
      unchanged = ((await getWallpaperSelectionDB())?.wallpaper ?? null) === old && state.customWallpaper === old && modalState.draftWallpaper === old;
      previewOnly = await previewDraftWallpaper(next) === true && ((await getWallpaperSelectionDB())?.wallpaper ?? null) === old;
      await saveEditModal();
      blocked = state.editOpen && OverlayStack.top()?.id === 'editModal' && !!dom.wallpaperError.textContent
        && ((await getWallpaperSelectionDB())?.wallpaper ?? null) === old;
    } finally { IDBObjectStore.prototype.put = put; }
    IDBObjectStore.prototype.delete = function(...args) {
      const request = remove.apply(this, args);
      request.addEventListener('success', () => request.transaction.abort());
      return request;
    };
    let deleteFalse;
    try { deleteFalse = await removeWallpaperDB() === false && ((await getWallpaperSelectionDB())?.wallpaper ?? null) === old; }
    finally { IDBObjectStore.prototype.delete = remove; }
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function() { throw new DOMException('quota', 'QuotaExceededError'); };
    let saved, restored;
    try {
      // 测试 IDB 不受 LocalStorage 配额错误影响；设置保存的其他字段仍可能独立失败。
      saved = await commitWallpaperSelection(next) === true && ((await getWallpaperSelectionDB())?.wallpaper ?? null) === next;
      await commitWallpaperSelection(backgrounds[3]);
      state.bg = 0; state.customWallpaper = null;
      await restoreWallpaper();
      restored = state.bg === 3 && ((await getWallpaperSelectionDB())?.wallpaper ?? null) === null;
    } finally { Storage.prototype.setItem = setItem; }
    const NativeImage = window.Image;
    let pending;
    window.Image = class { constructor() { pending = this; } };
    let resetCancelsPending;
    try {
      const stopped = previewDraftWallpaper('https://pending.example.com/image.png');
      const stoppedImage = pending;
      resetAllSettings();
      dom.confirmOkBtn.click();
      resetCancelsPending = await stopped === false && !state.editOpen && stoppedImage.onload === null &&
        ((await getWallpaperSelectionDB())?.wallpaper ?? null) === null && state.customWallpaper === null;
    } finally { window.Image = NativeImage; }
    await commitWallpaperSelection(next);
    const savedSelection = (await getWallpaperSelectionDB())?.wallpaper === next;
    cancelEditModal();
    return {empty, restoredLegacy, writeFalse, commitFalse, unchanged, previewOnly, blocked, deleteFalse, saved, restored, resetCancelsPending, savedSelection};
  })()`);
      assert.equal(Object.values(result).every(Boolean), true, JSON.stringify(result));
      await send('Page.enable');
      const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__blockedIDBProbe = true;
    indexedDB.open = () => { const request = {}; queueMicrotask(() => request.onerror?.()); return request; };
  ` });
      await send('Page.reload');
      await waitFor(evalJS, 'window.__blockedIDBProbe && typeof commitWallpaperSelection === "function"');
      assert.equal(await evalJS('(async () => await commitWallpaperSelection(backgrounds[1]) === false)()'), true);
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      await send('Page.reload');
      await waitFor(evalJS, '!window.__blockedIDBProbe && typeof commitWallpaperSelection === "function" && !!state.customWallpaper');
      assert.equal(await evalJS('(async () => (((await getWallpaperSelectionDB())?.wallpaper ?? null)) === state.customWallpaper)()'), true);
      await evalJS('commitWallpaperSelection(backgrounds[3])');
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'b', code: 'KeyB', modifiers: 2, windowsVirtualKeyCode: 66 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'b', code: 'KeyB', modifiers: 2, windowsVirtualKeyCode: 66 });
      await waitFor(evalJS, 'state.bg === 4');
      assert.equal(await evalJS('getWallpaperSelectionDB().then(selection => selection?.bg)'), 4);
    } finally {
      await chrome.close();
      await server.close();
    }
});

test("IndexedDB 版本升级协商与多连接生命周期 (onversionchange)", async () => {
    const { server, chrome, evalJS } = await launchSession();
    try {
        const upgradeNegotiated = await evalJS(`(async () => {
            await getWallpaperSelectionDB();
            return new Promise((resolve) => {
                let versionChanged = false;
                const req = indexedDB.open(CONFIG.IDB.NAME, CONFIG.IDB.VERSION + 1);
                req.onblocked = () => resolve(false);
                req.onupgradeneeded = () => { versionChanged = true; };
                req.onsuccess = (e) => {
                    e.target.result.close();
                    resolve(versionChanged);
                };
                req.onerror = () => resolve(false);
            });
        })()`);
        assert.equal(upgradeNegotiated, true, '旧连接必须响应 onversionchange 自动释放，允许版本升级顺利完成');
    } finally {
        await chrome.close();
        await server.close();
    }
});
