import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchSession, navigateAndWait, waitFor } from './support/helpers.mjs';

test('壁纸主题采样与暗度处理', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  async function sample({ width, height, viewportWidth = width, viewportHeight = height, bands, mask = 0 }) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: viewportWidth, height: viewportHeight, deviceScaleFactor: 1, mobile: false
    });
    const url = await evalJS(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = ${width}; canvas.height = ${height};
      const ctx = canvas.getContext('2d');
      for (const band of ${JSON.stringify(bands)}) {
        ctx.fillStyle = band.color;
        ctx.fillRect(band.x, band.y, band.width, band.height);
      }
      ${mask === null ? "localStorage.removeItem('maskOpacity');" : `localStorage.setItem('maskOpacity', ${JSON.stringify(JSON.stringify(mask))});`}
      const url = canvas.toDataURL();
      await setWallpaperSelectionDB({ wallpaper: url, bg: 0 });
      await restoreWallpaper();
      return url;
    })()`);
    await waitFor(evalJS, `getPreparedWallpaperImage(${JSON.stringify(url)}) && storageGet(CONFIG.KEYS.WALLPAPER_META)?.appearance?.mask === ${JSON.stringify(mask)}`);
    return evalJS(`({
      bright: document.documentElement.classList.contains('wallpaper-bright'),
      tint: document.documentElement.style.getPropertyValue('--glass-tint').split(',').map(Number)
    })`);
  }

  try {
    // 等初始壁纸解码完成，避免覆盖测试采样
    await waitFor(evalJS, 'getPreparedWallpaperImage(backgrounds[state.bg]) !== null');
    const gray = { width: 800, height: 800, bands: [{ x: 0, y: 0, width: 800, height: 800, color: 'rgb(150, 150, 150)' }] };
    assert.deepEqual(await sample(gray), { bright: true, tint: [150, 150, 150] }, '零遮罩不应误用默认暗度');
    for (const mask of [20, null, 'invalid']) {
      assert.deepEqual(await sample({ ...gray, mask: /** @type {any} */ (mask) }), { bright: false, tint: [140, 140, 140] }, '显式、缺省及非法暗度均正确处理');
    }
    const split = await sample({ width: 800, height: 800, bands: [
      { x: 0, y: 0, width: 800, height: 800, color: 'rgb(60, 80, 200)' },
      { x: 0, y: 0, width: 800, height: 200, color: 'white' }
    ] });
    assert.equal(split.bright, true, '顶栏保留顶部亮度采样');
    assert.ok(split.tint[2] > split.tint[0] + 70, '环境色应包含中央及下方蓝色区域');
    for (const portrait of [true, false]) {
      const width = portrait ? 1200 : 800, height = portrait ? 800 : 1200;
      const cropped = await sample({ width, height, viewportWidth: portrait ? 400 : 800, viewportHeight: portrait ? 800 : 400, bands: [
        { x: 0, y: 0, width, height, color: 'white' },
        { x: portrait ? 400 : 0, y: portrait ? 0 : 400, width: portrait ? 400 : 800, height: portrait ? 800 : 400, color: 'rgb(60, 100, 200)' }
      ] });
      assert.equal(cropped.bright, false, '顶部主题采样应排除被裁掉的白色区域');
      assert.ok(cropped.tint.every((value, i) => Math.abs(value - [60, 100, 200][i]) <= 2),
        '横纵向 cover 裁切均应排除不可见白色区域：' + cropped.tint);
    }
    const blocked = await evalJS(`(async () => {
      const read = CanvasRenderingContext2D.prototype.getImageData;
      let attempts = 0;
      const canvas = document.createElement('canvas');
      canvas.getContext('2d').fillRect(0, 0, 1, 1);
      const img = new Image();
      img.src = canvas.toDataURL();
      await img.decode();
      CanvasRenderingContext2D.prototype.getImageData = function() {
        attempts++;
        throw new DOMException('Canvas pixels are not readable', 'SecurityError');
      };
      try {
        applyWallpaper(img.src, false, img);
        previewDraftMaskOpacity(21);
        await new Promise(requestAnimationFrame);
        previewDraftMaskOpacity(22);
        await new Promise(requestAnimationFrame);
        return [attempts, document.documentElement.style.getPropertyValue('--glass-tint')];
      } finally { CanvasRenderingContext2D.prototype.getImageData = read; }
    })()`);
    assert.deepEqual(blocked, [1, '255, 255, 255'], '同一不可读图片的暗度预览不反复取色');
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('启动壁纸撞上切屏时先显示，取色等待空闲且不会覆盖新壁纸', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  try {
    await waitFor(evalJS, 'getPreparedWallpaperImage(backgrounds[state.bg]) !== null');
    await evalJS(`(() => {
      const idle = window.requestIdleCallback;
      const decode = HTMLImageElement.prototype.decode;
      const reads = CanvasRenderingContext2D.prototype.getImageData;
      const probe = window.wallpaperProbe = { idle: [], reads: 0 };
      window.requestIdleCallback = (callback, options) => {
        if (options?.timeout !== 300) return idle.call(window, callback, options);
        return probe.idle.push(callback);
      };
      HTMLImageElement.prototype.decode = function() {
        if (this.src !== probe.url) return decode.call(this);
        return new Promise(resolve => { probe.releaseDecode = resolve; });
      };
      CanvasRenderingContext2D.prototype.getImageData = function(...args) {
        probe.reads++;
        return reads.apply(this, args);
      };
      probe.restore = async color => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        probe.url = canvas.toDataURL();
        probe.releaseDecode = null;
        await setWallpaperSelectionDB({ wallpaper: probe.url, bg: 0 });
        await restoreWallpaper();
      };
      localStorage.setItem('maskOpacity', '0');
    })()`);
    const finishDecodeDuringEntry = async color => {
      await evalJS(`wallpaperProbe.restore(${JSON.stringify(color)})`);
      await waitFor(evalJS, '!!wallpaperProbe.releaseDecode');
      assert.equal(await evalJS(`(async () => {
        switchToNav();
        wallpaperProbe.releaseDecode();
        await Promise.resolve();
        return isScreenTransitioning() && dom.bgLayer.style.backgroundImage.includes(wallpaperProbe.url);
      })()`), true);
    };
    await finishDecodeDuringEntry('rgb(80, 100, 160)');
    assert.deepEqual(await evalJS('[wallpaperProbe.reads, wallpaperProbe.idle.length]'), [0, 0]);
    await waitFor(evalJS, 'wallpaperProbe.idle.length === 1');
    assert.deepEqual(await evalJS(`(() => {
      switchToStart();
      wallpaperProbe.idle.shift()();
      return [isScreenTransitioning(), wallpaperProbe.reads];
    })()`), [true, 0]);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await waitFor(evalJS, 'wallpaperProbe.idle.length === 1');
    assert.deepEqual(await evalJS(`(() => {
      wallpaperProbe.idle.shift()();
      return [isScreenTransitioning(), wallpaperProbe.reads];
    })()`), [false, 2]);
    await waitFor(evalJS, "storageGet(CONFIG.KEYS.WALLPAPER_META)?.appearance?.tint === '80, 100, 160'");

    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await finishDecodeDuringEntry('rgb(180, 80, 120)');
    await evalJS("reconcileScreenState('nav', true)");
    await waitFor(evalJS, 'wallpaperProbe.idle.length === 1');
    await evalJS(`(async () => {
      const image = new Image();
      image.src = backgrounds[1];
      await image.decode();
      applyWallpaper(backgrounds[1], false, image);
    })()`);
    assert.deepEqual(await evalJS(`(() => {
      wallpaperProbe.idle.shift()();
      return [wallpaperProbe.reads, document.documentElement.style.getPropertyValue('--glass-tint') === PRESET_TINTS[1]];
    })()`), [2, true]);
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('壁纸解码、迟到结果隔离与原图上传校验', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64');
  const { server, chrome, evalJS } = await launchSession(0, {
    '/decode.png': (req, res) => {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png);
    }
  });
  try {
    // 等启动恢复完成后再接管 decode，避免恢复任务覆盖测试中的新壁纸。
    await waitFor(evalJS, '!!getPreparedWallpaperImage(getCommittedWallpaperUrl())');
    const result = await evalJS(`(async () => {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
      const pending = new Map();
      const wait = async predicate => {
        const deadline = Date.now() + 3000;
        while (!predicate()) {
          if (Date.now() > deadline) throw new Error('Decode regression timed out');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      };
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const url = tag => location.origin + '/decode.png?' + tag;
      const showing = tag => dom.bgLayer.style.backgroundImage.includes('/decode.png?' + tag);
      try {
        Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: function() {
          return new Promise((resolve, reject) => pending.set(this.src, { resolve, reject }));
        } });
        const before = dom.bgLayer.style.backgroundImage;
        applyWallpaper(url('old'), false);
        await wait(() => pending.has(url('old')));
        const waitsForDecode = dom.bgLayer.style.backgroundImage === before;
        applyWallpaper(url('new'), false);
        await wait(() => pending.has(url('new')));
        pending.get(url('new')).resolve();
        await wait(() => showing('new'));
        pending.get(url('old')).resolve();
        await frame();
        const staleIgnored = showing('new');
        applyWallpaper(url('broken'), false);
        await wait(() => pending.has(url('broken')));
        pending.get(url('broken')).reject(new DOMException('Decode failed', 'EncodingError'));
        await frame();
        const failedKeepsCurrent = showing('new');
        delete HTMLImageElement.prototype.decode;
        applyWallpaper(url('fallback'), false);
        await wait(() => showing('fallback'));
        return { waitsForDecode, staleIgnored, failedKeepsCurrent, unsupportedFallback: showing('fallback') };
      } finally {
        Object.defineProperty(HTMLImageElement.prototype, 'decode', descriptor);
      }
    })()`);
    assert.equal(Object.values(result).every(Boolean), true, JSON.stringify(result));

    const uploadResult = await evalJS(`(async () => {
      const wait = async predicate => {
        const deadline = Date.now() + 5000;
        while (!predicate()) {
          if (Date.now() > deadline) throw new Error('Upload timeout');
          await new Promise(r => setTimeout(r, 20));
        }
      };
      await openEditModal();
      document.getElementById('tab-btn-appearance').click();
      const input = dom.uploadBgInput;
      const put = file => {
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      put(new File(['x'], 'bad.txt', { type: 'text/plain' }));
      const invalidBlocked = OverlayStack.top()?.id === 'editModal' && !!dom.wallpaperError.textContent;
      put(new File(['<svg></svg>'], 'bad.svg', { type: 'image/svg+xml' }));
      const svgBlocked = !!dom.wallpaperError.textContent;
      const oversizedBlocked = uploadWallpaper({ type: 'image/png', size: CONFIG.APPEARANCE.MAX_UPLOAD_BYTES + 1 }) === false
        && !!dom.wallpaperError.textContent;
      const source = document.createElement('canvas');
      source.width = 64;
      source.height = 48;
      source.getContext('2d').fillRect(0, 0, 64, 48);
      const blob = await new Promise(resolve => source.toBlob(resolve, 'image/png'));
      const before = state.customWallpaper;
      put(new File([blob], 'sample.png', { type: 'image/png' }));
      await wait(() => modalState.draftWallpaper?.startsWith('data:image/png'));
      const previewOnly = state.customWallpaper === before;
      await saveEditModal();
      return {
        invalidBlocked, svgBlocked, oversizedBlocked, previewOnly,
        persisted: state.customWallpaper?.startsWith('data:image/png') &&
          (await getWallpaperSelectionDB())?.wallpaper === state.customWallpaper,
        inputCleared: input.value === ''
      };
    })()`);
    assert.equal(Object.values(uploadResult).every(Boolean), true, JSON.stringify(uploadResult));
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('自定义壁纸和暗度预览只更新当前画面，保存后同步首帧色调', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  const getHint = () => evalJS('storageGet(CONFIG.KEYS.WALLPAPER_META).appearance');
  try {
    await evalJS(`(async () => {
      const solid = color => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color; ctx.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL();
      };
      window.whiteWallpaper = solid('white');
      window.blackWallpaper = solid('black');
      await commitWallpaperSelection(whiteWallpaper);
      await restoreWallpaper();
    })()`);
    await waitFor(evalJS, `storageGet(CONFIG.KEYS.WALLPAPER_META)?.appearance?.themeColor === '#d9d9d9'`);
    const savedWhite = await getHint();
    await evalJS('openEditModal()');
    await evalJS('previewDraftWallpaper(blackWallpaper)');
    assert.equal(await evalJS('document.documentElement.style.colorScheme'), 'dark');
    assert.deepEqual(await getHint(), savedWhite);
    assert.deepEqual(await evalJS(`(() => {
      const NativeImage = window.Image;
      let reloads = 0;
      window.Image = class {
        set src(value) {
          if (value === whiteWallpaper) reloads++;
          queueMicrotask(() => this.onerror?.());
        }
      };
      try {
        cancelEditModal();
        return { reloads, restored: dom.bgLayer.style.backgroundImage.includes(whiteWallpaper),
          light: document.documentElement.style.colorScheme === 'light',
          tint: document.documentElement.style.getPropertyValue('--glass-tint'),
          faded: dom.bgLayerNext.classList.contains('is-crossfading') };
      } finally { window.Image = NativeImage; }
    })()`), { reloads: 0, restored: true, light: true, tint: savedWhite.tint, faded: false });
    assert.deepEqual(await getHint(), savedWhite);

    await evalJS('openEditModal()');
    await evalJS('previewDraftMaskOpacity(80)');
    await waitFor(evalJS, 'document.documentElement.style.colorScheme === "dark"');
    assert.deepEqual(await getHint(), savedWhite);
    await evalJS('saveEditModal()');
    assert.deepEqual(await getHint(), { mask: 80, aspect: savedWhite.aspect, isLight: false, themeColor: '#333333', tint: '140, 140, 140' });
    assert.equal(await evalJS('getWallpaperSelectionDB().then(record => record.wallpaper === whiteWallpaper)'), true);
    await send('Page.reload');
    await waitFor(evalJS, 'document.readyState === "complete" && typeof openEditModal === "function"');
    assert.equal(await evalJS('window.__INITIAL_THEME_COLOR__'), '#333333');
    assert.equal(await evalJS('document.documentElement.style.colorScheme'), 'dark');
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('壁纸按实际图层宽高比重新取色，首帧跳过不同裁切的缓存', async () => {
  const { server, chrome, send, evalJS, port } = await launchSession();
  const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const sampled = 'storageGet(CONFIG.KEYS.WALLPAPER_META)?.appearance';
  try {
    await resize(1200, 600);
    await evalJS(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 600;
      const context = canvas.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0, 0, 1200, 600);
      context.fillStyle = 'black';
      context.fillRect(400, 0, 400, 600);
      await commitWallpaperSelection(canvas.toDataURL());
      await restoreWallpaper();
    })()`);
    await waitFor(evalJS, `${sampled}?.aspect === 2 && document.documentElement.style.colorScheme === 'light'`);
    await resize(400, 900);
    await waitFor(evalJS, `document.documentElement.style.colorScheme === 'dark'`);
    assert.equal(await evalJS('document.querySelector(\'meta[name="theme-color"]\').content'), '#000000');

    const origin = `http://127.0.0.1:${port}/`;
    const ready = `!!window.dom?.bgLayer && ${sampled}?.aspect === dom.bgLayer.clientWidth / dom.bgLayer.clientHeight`;
    await navigateAndWait(send, evalJS, origin + '?crop=changed', ready);
    assert.equal(await evalJS('window.__INITIAL_THEME_COLOR__ ?? null'), null);
    await navigateAndWait(send, evalJS, origin + '?crop=matched', ready);
    assert.equal(await evalJS('window.__INITIAL_THEME_COLOR__'), '#000000');
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('壁纸共享加载、图片复用与失败重试', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64');
  const { server, chrome, evalJS } = await launchSession(0, {
    '/reuse-wallpaper.png': (req, res) => {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(png);
    }
  });
  try {
    await waitFor(evalJS, '!!getPreparedWallpaperImage(getCommittedWallpaperUrl())');
    await evalJS(`(() => {
      window.reuseDecodeDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
      window.reuseSrcDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      window.reuseLoads = [];
      window.reuseDecodes = [];
      window.reusePending = new Map();
      Object.defineProperty(HTMLImageElement.prototype, 'src', { ...reuseSrcDescriptor, set: function(value) {
        if (String(value).includes('/reuse-wallpaper.png')) reuseLoads.push(value);
        return reuseSrcDescriptor.set.call(this, value);
      } });
      Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: function() {
        if (!this.src.includes('/reuse-wallpaper.png')) return reuseDecodeDescriptor.value.call(this);
        reuseDecodes.push(this.src);
        return new Promise((resolve, reject) => reusePending.set(this.src, { resolve, reject }));
      } });
      window.reuseUrl = tag => location.origin + '/reuse-wallpaper.png?' + tag;
      applyWallpaper(reuseUrl('shared'), true);
      applyWallpaper(reuseUrl('shared'), false);
    })()`);
    await waitFor(evalJS, 'reusePending.has(reuseUrl("shared"))');
    assert.deepEqual(await evalJS('[reuseLoads.length, reuseDecodes.length]'), [1, 1]);
    await evalJS('reusePending.get(reuseUrl("shared")).resolve()');
    await waitFor(evalJS, 'dom.bgLayer.style.backgroundImage.includes("?shared")');
    assert.equal(await evalJS('dom.bgLayerNext.classList.contains("is-crossfading")'), false);
    assert.equal(await evalJS(`(() => {
      applyWallpaper(reuseUrl('shared'), true);
      applyWallpaper(reuseUrl('shared'), true);
      return reuseLoads.length === 1 && reuseDecodes.length === 1 && !dom.bgLayerNext.classList.contains('is-crossfading');
    })()`), true);

    await evalJS('applyWallpaper(reuseUrl("fade"), true)');
    await waitFor(evalJS, 'reusePending.has(reuseUrl("fade"))');
    assert.equal(await evalJS(`(async () => {
      reusePending.get(reuseUrl('fade')).resolve();
      await Promise.resolve();
      const fading = dom.bgLayerNext.classList.contains('is-crossfading') && dom.bgLayerNext.getAnimations().length === 1;
      applyWallpaper(reuseUrl('fade'), true);
      return fading;
    })()`), true);
    await waitFor(evalJS, '!dom.bgLayerNext.classList.contains("is-crossfading")');
    assert.equal(await evalJS('dom.bgLayer.style.backgroundImage.includes("?fade")'), true);
    assert.equal(await evalJS('reuseDecodes.filter(url => url === reuseUrl("fade")).length'), 1);

    await evalJS('applyWallpaper(reuseUrl("retry"), false)');
    await waitFor(evalJS, 'reusePending.has(reuseUrl("retry"))');
    await evalJS('reusePending.get(reuseUrl("retry")).reject(new Error("decode failed"))');
    await waitFor(evalJS, 'dom.bgLayer.style.backgroundImage.includes("?fade")');
    await evalJS('new Promise(resolve => setTimeout(resolve, 0))');
    await evalJS('applyWallpaper(reuseUrl("retry"), false)');
    await waitFor(evalJS, 'reuseDecodes.filter(url => url === reuseUrl("retry")).length === 2');
    await evalJS('reusePending.get(reuseUrl("retry")).resolve()');
    await waitFor(evalJS, 'dom.bgLayer.style.backgroundImage.includes("?retry")');

    const fadeStart = await evalJS(`(async () => {
      const prepare = async url => {
        const image = new Image(); image.src = url; await image.decode(); return image;
      };
      const [base, next] = await Promise.all(backgrounds.slice(0, 2).map(prepare));
      applyWallpaper(backgrounds[0], false, base);
      applyWallpaper(backgrounds[1], true, next);
      return { base: dom.bgLayer.style.backgroundImage, opacity: dom.bgLayerNext.style.opacity };
    })()`);
    assert.match(fadeStart.base, /bg1\.avif/);
    assert.equal(fadeStart.opacity, '0');

    assert.equal(await evalJS(`(async () => {
      const snapshot = () => [dom.bgLayer.style.backgroundImage, dom.bgLayerNext.style.backgroundImage,
        document.documentElement.style.colorScheme, document.documentElement.style.getPropertyValue('--glass-tint')];
      applyWallpaper(backgrounds[1], false);
      const before = snapshot();
      const nativeDecode = HTMLImageElement.prototype.decode;
      let startDecode;
      const decoded = new Promise(resolve => { startDecode = resolve; });
      HTMLImageElement.prototype.decode = function() {
        if (this.src.endsWith('/bg3.avif')) {
          startDecode();
          return Promise.reject(new Error('injected preset decode failure'));
        }
        return nativeDecode.call(this);
      };
      try {
        applyWallpaper(backgrounds[2], false);
        const pending = JSON.stringify(snapshot()) === JSON.stringify(before);
        await decoded;
        await Promise.resolve();
        return pending && JSON.stringify(snapshot()) === JSON.stringify(before);
      } finally { HTMLImageElement.prototype.decode = nativeDecode; }
    })()`), true);

    assert.equal(await evalJS(`(async () => {
      await commitWallpaperSelection(backgrounds[2]);
      const get = IDBObjectStore.prototype.get;
      let reads = 0;
      IDBObjectStore.prototype.get = function(key) {
        if (key === CONFIG.IDB.KEYS.SELECTION) reads++;
        return get.call(this, key);
      };
      try {
        await restoreWallpaper();
        return reads === 1 && state.bg === 2;
      } finally {
        IDBObjectStore.prototype.get = get;
      }
    })()`), true);
  } finally {
    try {
      await evalJS(`(() => {
        if (window.reuseDecodeDescriptor) Object.defineProperty(HTMLImageElement.prototype, 'decode', reuseDecodeDescriptor);
        if (window.reuseSrcDescriptor) Object.defineProperty(HTMLImageElement.prototype, 'src', reuseSrcDescriptor);
      })()`);
    } finally {
      await chrome.close();
      await server.close();
    }
  }
});

test('迟到壁纸响应取消、离线拒绝与损坏上传不影响当前选择', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64');
  let releaseSlow, releaseBroken;
  const { server, chrome, send, evalJS } = await launchSession(0, {
    '/audit-slow.png': (_req, res) => {
      releaseSlow = () => {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(png);
      };
    },
    '/audit-broken.png': (_req, res) => {
      releaseBroken = () => {
        res.writeHead(404);
        res.end('missing');
      };
    }
  });
  try {
    await evalJS(`selectWallpaper(location.origin + '/audit-slow.png'); true;`);
    await waitFor(() => typeof releaseSlow === 'function', 'slow wallpaper requested');
    await evalJS(`selectWallpaper(backgrounds[2]); true;`);
    await waitFor(evalJS, 'state.bg === 2 && !state.customWallpaper');
    releaseSlow();
    await evalJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal(await evalJS('state.bg === 2 && !state.customWallpaper && modalState.draftWallpaper === null'), true);

    await evalJS(`selectWallpaper(location.origin + '/audit-broken.png'); true;`);
    await waitFor(() => typeof releaseBroken === 'function', 'broken wallpaper requested');
    await evalJS(`selectWallpaper(null); true;`);
    await waitFor(evalJS, 'state.bg === 0 && !state.customWallpaper');
    releaseBroken();
    await evalJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    assert.equal(await evalJS("OverlayStack.top()?.id !== 'confirmModal' && !state.customWallpaper"), true);

    await evalJS(`(async () => { await openEditModal(); await previewDraftWallpaper(backgrounds[1]); })()`);
    const beforePreset = await evalJS('getWallpaperSelectionDB().then(JSON.stringify)');
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    assert.equal(await evalJS('previewDraftWallpaper(backgrounds[7])'), false);
    assert.equal(await evalJS('getWallpaperSelectionDB().then(JSON.stringify)'), beforePreset);
    await evalJS('dom.confirmOkBtn.click()');
    assert.equal(await evalJS('previewDraftWallpaper(backgrounds[1])'), true);
    await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    assert.equal(await evalJS('previewDraftWallpaper(backgrounds[7])'), true);
    await evalJS('cancelEditModal()');

    const upload = await evalJS(`(async () => {
      await openEditModal(); await previewDraftWallpaper(backgrounds[1]);
      const before = JSON.stringify(await getWallpaperSelectionDB());
      uploadWallpaper(new File(['broken-image'], 'broken.png', { type: 'image/png' }));
      const prepared = await flushWallpaperSelection();
      return { failed: !prepared, same: before === JSON.stringify(await getWallpaperSelectionDB()),
        localError: !!dom.wallpaperError.textContent && OverlayStack.top()?.id === 'editModal' };
    })()`);
    assert.deepEqual(upload, { failed: true, same: true, localError: true });
    await evalJS('cancelEditModal()');
  } finally {
    await chrome.close();
    await server.close();
  }
});
