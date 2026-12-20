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
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('本地原图上传、预览与保存', async () => {
  const { server, chrome, evalJS } = await launchSession();
  try {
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
        invalidBlocked, previewOnly,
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

test('预设壁纸淡入与离线重试', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  try {
    await waitFor(evalJS, '!!getPreparedWallpaperImage(getCommittedWallpaperUrl())');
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
    await waitFor(evalJS, 'dom.bgLayer.style.backgroundImage.includes("bg2.avif")');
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
  } finally {
    await chrome.close();
    await server.close();
  }
});
