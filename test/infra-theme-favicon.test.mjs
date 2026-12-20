import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { launchSession, waitFor, navigateAndWait } from './support/helpers.mjs';
import { DIST_DIR } from './support/server.mjs';
import { test } from 'node:test';

test('PWA 身份跟随部署目录，同源子目录不会共用根目录身份', async () => {
    const built = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
    const manifest = readFileSync(join(DIST_DIR, 'manifest.json'), 'utf8');
    const { server, chrome, send, evalJS } = await launchSession(0, {
      '/pwa-probe.html': built.replace('href="./manifest.json"', 'href="./nested/manifest.json"'),
      '/nested/manifest.json': (_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/manifest+json' });
        res.end(manifest);
      }
    });
    try {
      await send('Network.enable');
      await send('Network.setBypassServiceWorker', { bypass: true });
      const origin = `http://127.0.0.1:${server.port}`;
      for (const [page, path] of [['/', '/'], ['/pwa-probe.html', '/nested/']]) {
        await navigateAndWait(send, evalJS, origin + page, 'typeof openEditModal === "function"');
        const result = await send('Page.getAppManifest');
        assert.deepEqual(result.errors, []);
        assert.equal(result.manifest.id, origin + path);
        assert.equal(result.manifest.startUrl, origin + path);
        assert.equal(result.manifest.scope, origin + path);
      }
    } finally {
      await chrome.close();
      await server.close();
    }
});

test('主题配置与首屏恢复', async () => {
    const require = createRequire(import.meta.url);
    const { injectThemeConfig } = require('../scripts/build.cjs');
    const template = '/* INJECT_THEME_CONFIG */\nglobalThis.result = { themes: PRESET_THEMES, tints: PRESET_TINTS, colors: PRESET_THEME_COLORS };';
    const readConfig = path => {
      const context = {};
      vm.runInNewContext(injectThemeConfig(template, path), context);
      return JSON.parse(JSON.stringify(context.result));
    };
    const expected = readConfig();
    const fixtureDir = mkdtempSync(join(process.env.GLASS_TEST_TMPDIR || tmpdir(), 'glass-theme-config-'));
    try {
      const source = readFileSync(new URL('../src/js/config/themes.js', import.meta.url), 'utf8');
      const fixture = join(fixtureDir, 'themes.js');
      writeFileSync(fixture, source.replace('#ffffff', '#fefefe'));
      assert.equal(readConfig(fixture).themes[1].color, '#fefefe');
      writeFileSync(fixture, source.replace('#ffffff', '#ededed'));
      assert.equal(readConfig(fixture).themes[1].color, '#ededed');
      writeFileSync(fixture, source.replace('125, 140, 165', '</script><script>'));
      const safe = injectThemeConfig(template, fixture);
      assert.equal(safe.includes('</script>'), false);
      assert.equal(readConfig(fixture).tints[0], '</script><script>');
      assert.throws(() => injectThemeConfig(''), /必须出现一次/);
      assert.throws(() => injectThemeConfig(template + template), /必须出现一次/);
    } finally {
      rmSync(fixtureDir, { recursive: true, force: true });
    }

    // 在 defer 应用执行前采样，避免运行时修正掩盖首屏配色错误。
    const built = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
    const probeBody = (name) => `window.${name} = {
  theme: window.__INITIAL_THEME__, tint: document.documentElement.style.getPropertyValue('--glass-tint'),
  color: document.documentElement.style.backgroundColor,
  bright: document.documentElement.classList.contains('wallpaper-bright'),
  engine: window.__PRE_ENGINE__?.name,
  mask: document.getElementById('bgOverlay')?.style.backgroundColor
};`;
    const headBody = probeBody('__headThemeProbe');
    const bodyBody = probeBody('__bodyThemeProbe');
    const sha256 = async (/** @type {string} */ text) => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return `'sha256-${Buffer.from(digest).toString('base64')}'`;
    };
    const probeHashes = `${await sha256(headBody)} ${await sha256(bodyBody)}`;
    const probeHtml = built
      .replace(/(<meta\s+http-equiv="Content-Security-Policy"[^>]*script-src[^;"]+)/i, `$1 ${probeHashes}`)
      .replace('</head>', `<script>${headBody}</script></head>`)
      .replace('</body>', `<script>${bodyBody}</script></body>`);
    const { server, chrome, send, evalJS } = await launchSession(0, { '/theme-probe.html': probeHtml });
    try {
      // 首屏探针使用独立 HTML 路由；绕过 SW 导航回退，确保每次读取探针页面。
      await send('Network.enable');
      await send('Network.setBypassServiceWorker', { bypass: true });
      for (const warm of [false, true]) {
        for (let index = 0; index < expected.themes.length; index++) {
          const token = `${warm}-${index}`;
          const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        localStorage.clear();
        localStorage.setItem('bg', '${warm ? (index + 1) % expected.themes.length : index}');
        localStorage.setItem('preferredEngine', '"wikipedia"');
        ${warm ? `localStorage.setItem('glass_wallpaper_meta', JSON.stringify({custom:false,bg:${index}}));
            localStorage.setItem('glass_theme_cache', JSON.stringify({isLight:false})); localStorage.setItem('glass_tint_cache', '1, 2, 3');` : ''}
      ` });
          await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/theme-probe.html?probe=${token}`,
            "!!window.__headThemeProbe && typeof window.openEditModal === 'function'");
          const actual = await evalJS(`({ head: __headThemeProbe, runtimeTheme: PRESET_THEMES[${index}], runtimeTint: PRESET_TINTS[${index}] })`);
          assert.deepEqual(actual.head.theme, { ...expected.themes[index], themeColor: expected.colors[index] });
          assert.deepEqual(actual.runtimeTheme, expected.themes[index]);
          assert.equal(actual.head.tint, expected.tints[index]);
          assert.equal(actual.runtimeTint, expected.tints[index]);
          assert.equal(actual.head.bright, expected.themes[index].isLight);
          assert.equal(actual.head.color, expected.themes[index].isLight ? 'rgb(255, 255, 255)' : 'rgb(11, 15, 25)');
          assert.equal(await evalJS(`document.getElementById('preloadWallpaper').href === new URL(window.__imageAssetUrl(backgrounds[${index}]), location.href).href`), true);
          assert.equal(actual.head.engine, 'Wikipedia');
          assert.deepEqual(await evalJS(`({
            engine:state.engine,
            picked:dom.dropdownMenu.querySelector('[aria-checked="true"]')?.dataset.engine,
            svg:!!dom.engineIcon.querySelector('svg')
          })`), { engine:'wikipedia', picked:'wikipedia', svg:true });
          await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
        }
      }

      for (const [saved, expectedMask] of [['50', 'rgba(0, 0, 0, 0.5)'], ['100', 'rgba(0, 0, 0, 0.8)'], ['null', 'rgba(0, 0, 0, 0.15)']]) {
        const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', {
          source: `localStorage.setItem('maskOpacity', ${JSON.stringify(saved)});`
        });
        await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/theme-probe.html?mask=${saved}`,
          "!!window.__bodyThemeProbe && typeof window.openEditModal === 'function'");
        assert.deepEqual(await evalJS('[__bodyThemeProbe.mask, dom.bgOverlay.style.backgroundColor]'), [expectedMask, expectedMask]);
        await send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
      }

      await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 800, deviceScaleFactor: 1, mobile: false });
      const { identifier: customProbe } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    localStorage.clear();
    localStorage.setItem('glass_wallpaper_meta', JSON.stringify({custom:true,bg:0,appearance:{mask:null,aspect:1.25,isLight:true,tint:'1, 2, 3'}}));
    localStorage.setItem('preferredEngine', JSON.stringify('__proto__'));
  ` });
      await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/theme-probe.html?probe=custom-meta`,
        "!!window.__bodyThemeProbe && typeof window.openEditModal === 'function'");
      const custom = await evalJS('({body:__bodyThemeProbe, preload:__PRELOADED_BG__, hasLink:!!document.getElementById("preloadWallpaper")})');
      assert.equal(custom.body.theme.isLight, true);
      assert.equal(custom.body.color, 'rgb(255, 255, 255)');
      assert.equal(custom.body.tint, '1, 2, 3');
      assert.equal(custom.body.engine, 'Bing', '首屏拒绝原型属性引擎');
      assert.equal(await evalJS('dom.engineName.textContent'), 'Bing');
      assert.equal(custom.preload, '');
      assert.equal(custom.hasLink, false);
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier:customProbe });
    } finally {
      await chrome.close();
      await server.close();
    }
});

test("Service Worker 支持图标直达和应用入口离线导航", async () => {
    const { server, chrome, send, evalJS } = await launchSession();
    const origin = `http://127.0.0.1:${server.port}`;
    try {
      // ready 在安装失败时可能一直不结束；与升级测试一致，明确检查激活状态并限时失败。
      await waitFor(evalJS, `navigator.serviceWorker.getRegistration().then(reg => reg?.active?.state === 'activated')`, 15000);
      await send('Page.reload');
      await waitFor(evalJS, '!!navigator.serviceWorker.controller && typeof openEditModal === "function"');
      for (const suffix of ['', '?v=icon-navigation']) {
        await navigateAndWait(send, evalJS, `${origin}/apple-touch-icon.png${suffix}`,
          'document.contentType === "image/png" && document.images[0]?.complete');
        const icon = await evalJS('({type:document.contentType,width:document.images[0].naturalWidth,height:document.images[0].naturalHeight})');
        assert.deepEqual(icon, { type: 'image/png', width: 180, height: 180 });
        await navigateAndWait(send, evalJS, origin + '/', 'typeof openEditModal === "function"');
      }
      await navigateAndWait(send, evalJS, `${origin}/icons/app/favicon.svg?v=icon-navigation`,
        'document.contentType === "image/svg+xml"');
      assert.equal(await evalJS('document.documentElement.localName'), 'svg');
      await send('Network.enable');
      await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      for (const entry of ['/?offline=1', '/index.html?offline=1']) {
        await navigateAndWait(send, evalJS, origin + entry, 'typeof openEditModal === "function" && !!navigator.serviceWorker.controller');
      }
    } finally {
      await chrome.close();
      await server.close();
    }
});
