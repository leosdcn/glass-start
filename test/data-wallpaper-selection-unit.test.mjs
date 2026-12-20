/** 无浏览器：真实选择、上传与渲染链路，仅替换图片、IDB、外壳主题和 DOM 边界。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildUnitBundle, runUnitBundle } from './support/unit-bundle.mjs';

const bundleText = await buildUnitBundle(`export * from './src/js/modules/wallpaper/wallpaper.js';
    export * from './src/js/modules/wallpaper/wallpaper-store.js';
    export {state,modalState} from './src/js/state/store.js';
    export {CONFIG,backgrounds} from './src/js/config/constants.js';`, b => {
    b.onLoad({ filter: /utils\/idb\.js$/ }, () => ({ contents: `
        export async function getWallpaperSelectionDB(){db.reads++;if(db.readGate) await db.readGate;return db.value}
        export async function setWallpaperSelectionDB(selection){
            db.attempts++; if(db.gate) await db.gate;
            if(db.fail) return false;
            db.value=selection; db.writes++; return true;
        }` }));
    b.onLoad({ filter: /core\/theme-engine\.js$/ }, () => ({ contents:
        'export function getWallpaperTheme(){};export function setWallpaperTheme(){};export function updateGlassTint(){};export function sampleCustomWallpaperTheme(){};export function syncWallpaperTheme(){};' }));
    b.onLoad({ filter: /core\/dialogs\.js$/ }, () => ({ contents:
        'export function showConfirm(message){messages.push(message)}' }));
});

function fixture() {
    class Element {
        isConnected = true; style = {};
        /** @type {any} */ animate;
        constructor() {
            const values = new Set();
            this.classList = { add: x => values.add(x), remove: x => values.delete(x), contains: x => values.has(x) };
        }
    }
    const base = new Element(), next = new Element(), images = [], messages = [], readers = [];
    const wallpaperError = { textContent: '' };
    const storage = new Map(), metrics = { storageWrites: 0, decodes: 0 };
    /** @type {{ value: any, reads: number, writes: number, attempts: number, fail: boolean, gate: Promise<void> | null }} */
    const db = { value: null, reads: 0, writes: 0, attempts: 0, fail: false, gate: null };
    const fades = [];
    next.animate = () => {
        const { promise, resolve, reject } = Promise.withResolvers();
        fades.push(resolve);
        return { finished: promise, cancel: () => reject(new Error('cancelled')) };
    };
    class Reader {
        static LOADING = 1;
        /** @type {(() => void) | undefined} */ onabort;
        /** @type {((ev: any) => void) | undefined} */ onload;
        constructor() { readers.push(this); this.readyState = 0; }
        readAsDataURL() { this.readyState = Reader.LOADING; }
        abort() { this.readyState = 2; this.onabort?.(); }
        complete(value) { this.readyState = 2; this.onload?.({ target: { result: value } }); }
    }
    const { app } = runUnitBundle(bundleText, {
        console, Element, db, messages, setTimeout, clearTimeout, FileReader: Reader,
        window: Object.assign(new EventTarget(), {
            matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
        }),
        document: {
            documentElement: { style: { getPropertyValue: () => '' } },
            getElementById: key => ({ bgLayer: base, bgLayerNext: next, wallpaperError })[key] ?? null
        },
        localStorage: { getItem: key => storage.get(key) ?? null,
            setItem(key, value) { metrics.storageWrites++; storage.set(key, value); },
            removeItem(key) { metrics.storageWrites++; storage.delete(key); } },
        ResizeObserver: class { observe() {} disconnect() {} },
        Image: class {
            naturalWidth = 100; complete = false;
            /** @type {Promise<void> | undefined} */ decodeGate;
            broken = false;
            constructor() { images.push(this); }
            async decode() {
                metrics.decodes++;
                if (this.decodeGate) await this.decodeGate;
                if (this.broken) throw new Error('Decode failed');
            }
        }
    });
    return { app, images, readers, db, metrics, messages, base, next, wallpaperError,
        async settleFade() {
            fades.splice(0).forEach(finish => finish());
            await Promise.resolve();
        }
    };
}
const url = 'https://wallpaper.example/image.png';
const drain = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

test('重复预览同一网络壁纸时，等待保存与渲染共用解码结果', async () => {
    const f = fixture(), { app } = f;
    app.modalState.phase = 'editing';
    const first = app.previewDraftWallpaper(url);
    const ready = app.flushWallpaperSelection();
    const repeated = app.previewDraftWallpaper(url);
    assert.equal(f.images.length, 1);
    await f.images[0].onload();
    assert.deepEqual(await Promise.all([first, repeated, ready]), [true, true, true]);
    assert.equal(app.modalState.draftWallpaper, url);
    assert.equal(f.db.attempts, 0);
    await f.settleFade();
    assert.equal(await app.previewDraftWallpaper(url), true);
    assert.equal(f.next.classList.contains('is-crossfading'), false, '已显示的图片不重播淡入');
    assert.equal(await app.commitWallpaperSelection(app.modalState.draftWallpaper), true);
    assert.equal(f.db.value.wallpaper, url);
    assert.equal(f.db.reads, 1, '提交预览结果只读取一次已保存选择');
    assert.equal(f.images.length, 1);
    assert.equal(f.metrics.decodes, 1);
});

test('重复预设提交跳过 IDB 与轻量提示写入，首次默认选择仍会落盘', async () => {
    const f = fixture(), { app } = f;
    assert.equal(await app.commitWallpaperSelection(app.backgrounds[0]), true);
    assert.equal(f.db.writes, 1, '内存默认值不能冒充已保存记录');
    const storageWrites = f.metrics.storageWrites;
    assert.equal(await app.commitWallpaperSelection(app.backgrounds[0]), true);
    assert.equal(f.db.attempts, 1);
    assert.equal(f.metrics.storageWrites, storageWrites);
    await app.commitWallpaperSelection(app.backgrounds[3]);
    assert.equal(f.db.writes, 2);
    assert.equal(f.db.value.bg, 3);
    f.db.value = { wallpaper: null, bg: 4 };
    await app.commitWallpaperSelection(app.backgrounds[3]);
    assert.equal(f.db.value.bg, 3, '其他标签改写后不能只按内存值去重');
});

test('快捷键从其他标签最新保存的预设继续轮播', async () => {
    const f = fixture();
    await f.app.commitWallpaperSelection(f.app.backgrounds[2]);
    f.db.value = { wallpaper: null, bg: 4 };
    const pending = f.app.switchBg();
    await drain();
    await f.images[0].onload();
    assert.equal(await pending, true);
    assert.equal(f.db.writes, 2);
    assert.equal(f.db.value.bg, 5);
});

test('网络或解码失败释放任务，重试能重新预览并保存', async () => {
    for (const decodeFailure of [false, true]) {
        const f = fixture(), { app } = f;
        app.modalState.phase = 'editing';
        const failed = app.previewDraftWallpaper(url);
        if (decodeFailure) { f.images[0].broken = true; await f.images[0].onload(); }
        else f.images[0].onerror();
        assert.equal(await failed, false);
        assert.equal(await app.flushWallpaperSelection(), false);
        assert.equal(f.db.attempts, 0);
        const retry = app.previewDraftWallpaper(url);
        await f.images[1].onload();
        assert.equal(await retry, true);
        assert.equal(await app.flushWallpaperSelection(), true);
        await app.commitWallpaperSelection(app.modalState.draftWallpaper);
        assert.equal(f.db.value.wallpaper, url);
    }
});

test('快捷键存储失败后重试复用已准备的预设图片', async () => {
    const f = fixture();
    f.db.fail = true;
    const first = f.app.switchBg();
    await drain();
    await f.images[0].onload();
    assert.equal(await first, false);
    assert.equal(f.db.writes, 0);
    f.db.fail = false;
    assert.equal(await f.app.switchBg(), true);
    assert.equal(f.images.filter(img => img.src === f.app.backgrounds[1]).length, 1);
    assert.equal(f.db.attempts, 2);
    assert.equal(f.db.value.bg, 1);
});

test('旧网络图片解码迟到或草稿关闭，不覆盖新预览或持久化', async () => {
    const f = fixture(), { app } = f;
    app.modalState.phase = 'editing';
    const first = app.previewDraftWallpaper(url);
    const gate = Promise.withResolvers();
    f.images[0].decodeGate = gate.promise;
    const loading = f.images[0].onload();
    const preset = app.previewDraftWallpaper(app.backgrounds[2]);
    await f.images[1].onload();
    assert.equal(await preset, true);
    assert.equal(await first, false);
    gate.resolve(undefined);
    await loading;
    await f.settleFade();
    assert.equal(app.modalState.draftWallpaper, app.backgrounds[2]);
    assert.match(f.base.style.backgroundImage, /bg3\.avif/);
    const cancelled = app.previewDraftWallpaper(url);
    app.closeWallpaperDraft();
    assert.equal(await cancelled, false);
    assert.equal(f.db.attempts, 0);
    assert.equal(f.messages.length, 0);
});

test('快捷键预设加载失败保留此前记录，恢复后可以重试', async () => {
    const f = fixture();
    await f.app.commitWallpaperSelection(f.app.backgrounds[1]);
    const failed = f.app.switchBg();
    await drain();
    f.images[0].onerror();
    assert.equal(await failed, false);
    assert.equal(f.db.value.bg, 1);
    assert.equal(f.app.state.bg, 1);
    const retry = f.app.switchBg();
    await drain();
    await f.images[1].onload();
    assert.equal(await retry, true);
    assert.equal(f.db.value.bg, 2);
});

test('设置打开取消仍在准备的快捷键选择，并等待已开始的写入', async () => {
    for (const phase of ['reading', 'loading', 'writing']) {
        const f = fixture();
        let release;
        f.db[phase === 'reading' ? 'readGate' : 'gate'] = new Promise(resolve => { release = resolve; });
        const live = f.app.switchBg();
        await drain();
        const load = f.images[0]?.onload;
        if (phase === 'writing') {
            await load();
            await drain();
            assert.equal(f.db.attempts, 1);
        }

        f.app.modalState.phase = 'opening';
        let opened = false;
        const draft = f.app.prepareWallpaperDraft(() => true).then(url => {
            opened = true;
            return url;
        });
        await drain();
        if (phase === 'writing') assert.equal(opened, false);
        release();
        const expected = f.app.backgrounds[phase === 'writing' ? 1 : 0];
        assert.equal(await draft, expected);
        assert.equal(await live, phase === 'writing');
        if (phase === 'loading') await load();
        if (phase === 'reading') assert.equal(f.images.length, 0);
        assert.equal(f.app.modalState.draftWallpaper, null);
        assert.equal(f.app.getCommittedWallpaperUrl(), expected);
        assert.equal(f.db.writes, phase === 'writing' ? 1 : 0);
    }
});

test('读取中的旧上传不能覆盖后选预设，保存等待新上传处理', async () => {
    const f = fixture(), { app } = f;
    app.modalState.phase = 'editing';
    app.uploadWallpaper({ type: 'image/png', size: 1024 });
    const lateRead = f.readers[0].onload;
    const presetPromise = app.previewDraftWallpaper(app.backgrounds[2]);
    await f.images[0].onload();
    await presetPromise;
    lateRead({ target: { result: 'data:image/png;base64,old' } });
    await drain();
    assert.equal(f.readers[0].readyState, 2);
    assert.equal(f.images.length, 1);
    assert.equal(app.modalState.draftWallpaper, app.backgrounds[2]);
    assert.equal(f.db.writes, 0);
    app.uploadWallpaper({ type: 'image/png', size: 1024 });
    let saved = false;
    const saving = app.flushWallpaperSelection().then(result => { saved = result; });
    await drain();
    assert.equal(saved, false);
    f.readers[1].complete('data:image/png;base64,new');
    await drain();
    await f.images[1].onload();
    await saving;
    assert.equal(saved, true);
    assert.equal(app.modalState.draftWallpaper, 'data:image/png;base64,new');
    assert.equal(f.db.writes, 0);
});

test('解码中的旧上传、旧错误回调不能覆盖新上传或重置', async () => {
    const f = fixture(), { app } = f;
    app.modalState.phase = 'editing';
    app.uploadWallpaper({ type: 'image/png', size: 1024 });
    f.readers[0].complete('data:image/png;base64,old');
    await drain();
    const oldLoad = f.images[0].onload, oldError = f.images[0].onerror;
    app.uploadWallpaper({ type: 'image/png', size: 1024 });
    f.readers[1].complete('data:image/png;base64,new');
    await drain();
    await f.images[1].onload();
    await app.flushWallpaperSelection();
    oldLoad(); oldError();
    await drain();
    assert.equal(f.db.writes, 0);
    assert.equal(app.modalState.draftWallpaper, 'data:image/png;base64,new');
    app.uploadWallpaper({ type: 'image/png', size: 1024 });
    const lateRead = f.readers[2].onload;
    const resetPromise = app.resetWallpaperSettings();
    await drain();
    if (f.images[2]) await f.images[2].onload();
    assert.equal(await resetPromise, true);
    app.revertDraftWallpaper();
    lateRead({ target: { result: 'data:image/png;base64,late' } });
    assert.equal(await app.flushWallpaperSelection(), true);
    assert.equal(app.state.customWallpaper, null);
    assert.equal(f.messages.length, 0);
});

test('超限、非法格式、读取或解码失败结束保存等待，重新选择可恢复', async () => {
    const f = fixture(), { app } = f;
    app.modalState.phase = 'editing';
    assert.equal(app.uploadWallpaper({ type: 'image/svg+xml', size: 512 }), false);
    assert.notEqual(f.wallpaperError.textContent, '');
    assert.equal(app.uploadWallpaper({ type: 'image/png', size: app.CONFIG.APPEARANCE.MAX_UPLOAD_BYTES + 1 }), false);
    assert.notEqual(f.wallpaperError.textContent, '');
    app.uploadWallpaper({ type: 'image/png', size: 1024 });
    f.readers[0].onerror();
    assert.equal(await app.flushWallpaperSelection(), false);
    assert.equal(f.db.writes, 0);
    assert.notEqual(f.wallpaperError.textContent, '');
    assert.equal(f.messages.length, 0);
    app.uploadWallpaper({ type: 'image/png', size: 1024 });
    f.readers[1].complete('data:image/png;base64,broken');
    await drain();
    f.images[0].onerror();
    assert.equal(await app.flushWallpaperSelection(), false);
    assert.equal(f.db.writes, 0);
    const presetPromise = app.previewDraftWallpaper(app.backgrounds[1]);
    await f.images[1].onload();
    await presetPromise;
    assert.equal(await app.flushWallpaperSelection(), true);
    assert.equal(app.modalState.draftWallpaper, app.backgrounds[1]);
});

test('取消设置终止读取或处理中的上传，迟到回调不渲染或保存', async () => {
    for (const phase of ['read', 'image']) {
        const f = fixture(), { app } = f;
        app.modalState.phase = 'editing';
        app.state.bg = 2;
        app.uploadWallpaper({ type: 'image/png', size: 1024 });
        let late;
        if (phase === 'read') {
            const callback = f.readers[0].onload;
            late = () => callback({ target: { result: 'data:image/png;base64,late' } });
        } else {
            f.readers[0].complete('data:image/png;base64,late');
            await drain();
            late = f.images[0].onload;
        }
        app.revertDraftWallpaper();
        await f.images.at(-1)?.onload();
        app.modalState.phase = 'closed';
        late();
        await app.flushWallpaperSelection();
        assert.equal(f.db.writes, 0, phase);
        assert.match(f.base.style.backgroundImage, /bg3\.avif/, phase);
        assert.equal(f.messages.length, 0, phase);
        assert.equal(f.readers[0].readyState, 2, phase);
    }
});
