import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIST_DIR, startServer } from './support/server.mjs';
import { launchChrome } from './support/cdp.mjs';
import { addNewDocumentScript, createEvaluator, waitFor } from './support/helpers.mjs';

test('Service Worker 升级、缓存校验与断网重载集成套件', async t => {
const source = readFileSync(join(DIST_DIR, 'sw.js'), 'utf8');
const builtVersion = readFileSync(join(DIST_DIR, 'index.html'), 'utf8').match(/__GLASS_BUILD_HTML__="([^"]+)"/)[1];
const wallpaperPath = source.match(/image-builds[/][0-9a-f]{24}[/]wallpapers[/]bg1[.]avif/)[0];
const iconPath = 'image-builds/' + 'a'.repeat(24) + '/icons/example.png';
const changedPath = iconPath.replace('a'.repeat(24), 'b'.repeat(24));
const migratedIcon = iconPath.replace('example.png', 'offline.png');
const imageRequests = [];
const fingerprinted = (req, res) => {
  if (offline) { req.socket.destroy(); return; }
  imageRequests.push(req.url);
  res.writeHead(200, {'Content-Type':req.url.endsWith('.png') ? 'image/png' : 'image/avif', 'Cache-Control':'no-store'});
  res.end(req.url);
};
let version = 101, failApp = false, failWallpaper = false, mismatch = false, offline = false;
let invalidIcon = true, manifestType = 'text/html', manifestBody = '<html>fallback</html>';
let wallpaperBodies = 0, wallpaperValidations = 0;
const initialCoreRequests = [];
const staleAppRequests = [];
let serveStaleApp = false;
let secondVersion = 105;
const nestedCaches = [
  'glass-scope-%2Fapp%2F-app-core-neighbor%2F-app-core-v100',
  'glass-scope-%2Fapp%2F-app-images-neighbor%2F-app-images-app-core-v100'
];
const activationPaused = /** @type {PromiseWithResolvers<void>} */ (Promise.withResolvers());
let releaseActivation;
const route = (kind) => (req, res) => {
  if (offline) { req.socket.destroy(); return; }
  const routeVersion = req.url.startsWith('/b/') ? secondVersion : version;
  const stamp = `app-core-v${routeVersion}`;
  if (kind === 'app' && req.url.split('?')[0].split('/').pop() !== stamp + '.js') {
    res.writeHead(404); res.end(); return;
  }
  let body;
  if (kind === 'worker') body = source.replaceAll(builtVersion, stamp)
    + "\nself.addEventListener('message', e => e.waitUntil(clients.matchAll({type:'window'}).then(list => e.ports[0].postMessage(list.length))));";
  // A 模拟固定路径部署，B 运行当前指纹构建，验证两种策略在不同 scope 下共存。
  if (kind === 'worker' && req.url.startsWith('/app/')) body = body.replace(wallpaperPath, 'wallpapers/bg1.avif');
  if (kind === 'worker' && routeVersion === 106) body = `
    self.addEventListener('activate', () => {
      const readCacheNames = CacheStorage.prototype.keys;
      CacheStorage.prototype.keys = async function () {
        CacheStorage.prototype.keys = readCacheNames;
        await fetch('./activation-gate', {cache: 'no-store'});
        return readCacheNames.call(this);
      };
    });
  ` + body;
  if (kind === 'html') body = `<!doctype html><html><head><script>window.__GLASS_BUILD_HTML__="${stamp}";</script><script src="./app-builds/${stamp}.js" defer></script></head><body>version ${routeVersion}</body></html>`;
  const appCacheReload = req.headers['cache-control'] === 'no-cache';
  const staleApp = kind === 'app' && routeVersion === 104 && serveStaleApp && !appCacheReload;
  if (kind === 'app') body = `window.__GLASS_BUILD_APP__="${mismatch || staleApp ? 'app-core-v999' : stamp}";window.appVersion=${routeVersion};fetch('./wallpapers/bg1.avif').then(r=>r.text()).then(()=>navigator.serviceWorker.register('./sw.js')).then(reg=>window.reg=reg);`;
  if (kind === 'image') body = `image-${routeVersion}-${req.url}`;
  const initialHTML = kind === 'html' && routeVersion === 101;
  const initialApp = kind === 'app' && routeVersion === 101;
  const htmlETag = `"${stamp}"`;
  if (initialHTML && req.headers['if-none-match'] === htmlETag) {
    initialCoreRequests.push([req.url, 304]);
    res.writeHead(304, { ETag: htmlETag, 'Cache-Control': 'public, max-age=0, must-revalidate' });
    res.end(); return;
  }
  if (initialHTML || initialApp) initialCoreRequests.push([req.url, 200]);
  if (kind === 'app' && routeVersion === 104 && serveStaleApp) staleAppRequests.push(appCacheReload);
  const wallpaper = kind === 'image' && req.url === '/app/wallpapers/bg1.avif';
  const etag = `"wallpaper-${routeVersion}"`;
  if (wallpaper && failWallpaper) {
    res.writeHead(200, { 'Content-Type':'text/html', 'Cache-Control':'no-store' });
    res.end('<html>wallpaper unavailable</html>');
    return;
  }
  if (wallpaper && req.headers['if-none-match'] === etag) {
    wallpaperValidations++;
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'public, max-age=31536000, immutable' });
    res.end(); return;
  }
  if (wallpaper) wallpaperBodies++;
  res.writeHead(kind === 'app' && failApp ? 503 : 200, {
    'Content-Type': kind === 'html' ? 'text/html' : kind === 'image' ? 'image/avif' : 'application/javascript',
    'Cache-Control': kind === 'image' || initialApp ? 'public, max-age=31536000, immutable'
      : initialHTML ? 'public, max-age=0, must-revalidate' : 'no-store',
    ...(wallpaper ? { ETag: etag } : initialHTML ? { ETag: htmlETag } : {})
  });
  res.end(body);
};
let server, chrome;
t.after(async () => {
  releaseActivation?.();
  if (chrome) await chrome.close().catch(() => {});
  if (server) await server.close().catch(() => {});
});
try {
  server = await startServer(0, undefined, {
  '/app/': route('html'), '/app/index.html': route('html'),
  ...Object.fromEntries([101, 102, 103, 1031, 104, 107].map(id => ['/app/app-builds/app-core-v' + id + '.js', route('app')])),
  '/app/sw.js': route('worker'), '/app/wallpapers/bg1.avif': route('image'),
  '/b/': route('html'), '/b/index.html': route('html'),
  ...Object.fromEntries([105, 106, 108].map(id => ['/b/app-builds/app-core-v' + id + '.js', route('app')])),
  '/b/sw.js': route('worker'), '/b/wallpapers/bg1.avif': route('image'),
  ['/b/' + wallpaperPath]: fingerprinted,
  ['/b/' + iconPath]: fingerprinted,
  ['/b/' + changedPath]: fingerprinted,
  '/b/activation-gate': (_req, res) => {
    releaseActivation = () => { releaseActivation = undefined; res.end(); };
    activationPaused.resolve(undefined);
  },
  '/app/icons/test.png': route('image'),
  '/app/icons/offline.png': route('image'),
  ['/app/' + migratedIcon]: fingerprinted,
  '/app/icons/recover.png': (req, res) => {
    if (!invalidIcon) return route('image')(req, res);
    res.writeHead(200, {'Content-Type':'text/html'});
    res.end('<html>fallback</html>');
  },
  '/app/manifest.json': (_req, res) => {
    res.writeHead(200, {'Content-Type':manifestType, 'Cache-Control':'no-store'});
    res.end(manifestBody);
  },
  '/status.html': '<!doctype html><html><head></head><body>uncontrolled status</body></html>'
});
const origin = `http://127.0.0.1:${server.port}`;
chrome = await launchChrome({ url: origin + '/app/' });
const { send } = chrome;
const evalJS = createEvaluator(send);
const update = async () => evalJS(`(async () => {
  await reg.update();
  const worker = reg.installing;
  if (worker && !['installed','redundant'].includes(worker.state)) await new Promise(resolve => {
    worker.addEventListener('statechange', () => { if (['installed','redundant'].includes(worker.state)) resolve(); });
  });
  return { waiting:!!reg.waiting, controlled:!!navigator.serviceWorker.controller,
    app:await (await fetch('./app-builds/' + window.__GLASS_BUILD_HTML__ + '.js')).text(), caches:await caches.keys() };
})()`);
  await send('Page.enable');
  await t.test('首次安装条件验证与损坏新版拒绝安装', async () => {
  await waitFor(evalJS, 'window.reg && reg.active?.state === "activated"', 15000);
  assert.deepEqual(initialCoreRequests, [
    ['/app/', 200], ['/app/app-builds/app-core-v101.js', 200], ['/app/', 304]
  ]);
  console.log('✅ SW 首次安装只条件验证一份 HTML，并复用 HTTP 缓存中的版本化脚本');
  assert.equal(wallpaperBodies, 1);
  assert.ok(wallpaperValidations >= 1);
  console.log('✅ 已下载壁纸在 SW 首次安装时使用 ETag 条件验证，正文只传输一次');
  await send('Page.reload');
  await waitFor(evalJS, '!!navigator.serviceWorker.controller && window.appVersion === 101 && !!window.reg');
  assert.equal(await evalJS("caches.keys().then(keys => keys.includes('app-favicons-v1'))"), false);
  await evalJS("Promise.all([caches.open('app-images-v2'), caches.open('unrelated-cache'), caches.open('app-favicons-v1').then(cache => cache.put('https://a.favicon.im/custom.test', new Response('custom-icon')))])");
  await evalJS(`Promise.all(${JSON.stringify(nestedCaches)}.map(key => caches.open(key)))`);
  assert.match(await evalJS("fetch('./icons/test.png').then(r => r.text())"), /image-101/);
  await evalJS("fetch('./icons/offline.png').then(r => r.text())");
  version = 102; failApp = true;
  const failed = await update();
  assert.equal(failed.waiting, false);
  assert.match(failed.app, /appVersion=101/);
  assert.equal(failed.caches.includes('glass-scope-%2Fapp%2F-app-core-v102'), false);
  version = 103; failApp = false; mismatch = true;
  const mixed = await update();
  assert.equal(mixed.waiting, false);
  assert.match(mixed.app, /appVersion=101/);
  assert.equal(mixed.caches.includes('glass-scope-%2Fapp%2F-app-core-v103'), false);
  console.log('✅ 核心资源 503 或 HTML/JS 指纹不一致时拒绝安装，残缺池删除，旧版继续服务');

  version = 1031; mismatch = false; failWallpaper = true;
  const missingWallpaper = await update();
  assert.equal(missingWallpaper.waiting, true);
  assert.equal(await evalJS("caches.open('glass-scope-%2Fapp%2F-app-core-v1031').then(c=>c.match('./wallpapers/bg1.avif')).then(Boolean)"), false);
  assert.match(missingWallpaper.app, /appVersion=101/);
  failWallpaper = false;
  console.log('✅ 壁纸重验证失败仍可安装新版，旧 HTTP 图片不写入新版缓存');

  version = 104; mismatch = false; serveStaleApp = true;
  const waiting = await update();
  serveStaleApp = false;
  assert.deepEqual(staleAppRequests, [false, true], '脚本指纹不匹配时绕过 HTTP 缓存重试');
  assert.equal(waiting.waiting, true);
  assert.match(await evalJS("caches.open('glass-scope-%2Fapp%2F-app-core-v104').then(c=>c.match('./wallpapers/bg1.avif')).then(r=>r.text())"), /image-104/);
  assert.match(waiting.app, /appVersion=101/);
  const { targetId } = await send('Target.createTarget', { url: origin + '/app/' });
  await waitFor(evalJS, `(async () => {
    const count = await new Promise(resolve => {
      const channel = new MessageChannel(); channel.port1.onmessage = event => resolve(event.data);
      navigator.serviceWorker.controller.postMessage('clients', [channel.port2]);
    });
    return count >= 2 && !!reg.waiting;
  })()`);
  await send('Target.closeTarget', { targetId });
  assert.equal(await evalJS('!!reg.waiting'), true);
  console.log('✅ 完整新版保持 waiting；关闭其他标签时仍有旧页面，控制权保持旧版');
  });

  await t.test('激活回收按 scope 隔离、恢复损坏资源与同源多实例并发激活', async () => {
  await send('Page.navigate', { url: origin + '/status.html' });
  await waitFor(evalJS, `(async () => { const r = await navigator.serviceWorker.getRegistration('/app/'); return r?.active?.state === 'activated' && !r.waiting; })()`, 15000);
  const keys = await evalJS('caches.keys()');
  assert.equal(keys.includes('glass-scope-%2Fapp%2F-app-core-v104'), true);
  assert.equal(keys.includes('glass-scope-%2Fapp%2F-app-core-v101'), true);
  assert.equal(keys.includes('glass-scope-%2Fapp%2F-app-images-app-core-v101'), true);
  assert.equal(keys.includes('glass-scope-%2Fapp%2F-app-images-app-core-v104'), true);
  assert.equal(keys.includes('app-favicons-v1'), true);
  assert.equal(await evalJS("caches.open('app-favicons-v1').then(cache => cache.match('https://a.favicon.im/custom.test')).then(response => response.text())"), 'custom-icon');
  assert.equal(keys.includes('unrelated-cache'), true);
  assert.ok(nestedCaches.every(key => keys.includes(key)), '升级只回收当前部署的缓存');
  assert.equal(await evalJS(`caches.open('glass-scope-%2Fapp%2F-app-images-app-core-v101').then(c=>c.match('/app/icons/offline.png')).then(r=>!!r)`),true);
  console.log('✅ 新版激活保留上一版核心与图片池');
  await send('Page.navigate', { url: origin + '/app/' });
  await waitFor(evalJS, 'window.appVersion === 104 && !!navigator.serviceWorker.controller && !!window.reg');
  await evalJS(`caches.open('glass-scope-%2Fapp%2F-app-core-v104').then(c=>c.put('./app-builds/app-core-v104.js',new Response(
    'window.__GLASS_BUILD_APP__="app-core-v999";', {headers:{'Content-Type':'application/javascript'}})))`);
  await send('Page.reload');
  await waitFor(evalJS, 'window.appVersion === 104 && !!window.reg');
  assert.match(await evalJS("caches.open('glass-scope-%2Fapp%2F-app-core-v104').then(c=>c.match('./app-builds/app-core-v104.js')).then(r=>r.text())"), /appVersion=104/);
  assert.equal(await evalJS("fetch('./icons/recover.png').then(r=>r.status)"), 503);
  assert.equal(await evalJS("fetch('./manifest.json').then(r=>r.status)"), 503);
  manifestType = 'application/manifest+json'; manifestBody = 'not JSON';
  assert.equal(await evalJS("fetch('./manifest.json').then(r=>r.status)"), 503);
  invalidIcon = false; manifestBody = '{"name":"Glass"}';
  assert.match(await evalJS("fetch('./icons/recover.png').then(r=>r.text())"), /image-104/);
  assert.deepEqual(await evalJS("fetch('./manifest.json').then(r=>r.json())"), {name:'Glass'});
  manifestType = 'text/html'; manifestBody = '<html>fallback</html>';
  assert.deepEqual(await evalJS("fetch('./manifest.json').then(r=>r.json())"), {name:'Glass'});
  assert.match(await evalJS("fetch('./icons/test.png').then(r => r.text())"), /image-104/);
  assert.match(await evalJS("fetch('./app-builds/app-core-v101.js').then(r => r.text())"), /appVersion=101/);
  assert.equal(await evalJS("fetch('./app-builds/app-core-v100.js').then(r => r.status)"), 503);
  console.log('✅ 新版接管后旧脚本仍按请求版本读取，缺失版本不会返回新版脚本');
  console.log('✅ 同 URL 图片跨版本获取新内容，旧 HTTP immutable 缓存不覆盖新版');
  // 同源第二实例安装与升级不能回收 A 的缓存。
  secondVersion = 105;
  await send('Page.navigate', {url:origin+'/b/'});
  await waitFor(evalJS, 'window.reg?.active?.state === "activated" && window.appVersion === 105');
  await send('Page.reload');
  await waitFor(evalJS, '!!navigator.serviceWorker.controller && !!window.reg');
  const fetchImage = path => evalJS(`fetch('./${path}').then(r => r.text())`);
  assert.equal(await fetchImage(iconPath), '/b/' + iconPath);
  assert.deepEqual(imageRequests, ['/b/' + wallpaperPath, '/b/' + iconPath]);
  secondVersion = 106;
  await update();
  await waitFor(evalJS,'!!reg.waiting');
  await evalJS(`window.activating = reg.waiting; activating.postMessage({type:'ACTIVATE_UPDATE'})`);
  const deadline = AbortSignal.timeout(8000);
  await Promise.race([activationPaused.promise, new Promise((_, reject) => {
    deadline.addEventListener('abort', () => reject(deadline.reason), { once: true });
  })]);
  assert.equal(await evalJS('activating.state'), 'activating');
  secondVersion = 108;
  await evalJS('reg.update().then(() => null)');
  await waitFor(evalJS, 'reg.waiting?.state === "installed"');
  releaseActivation();
  await waitFor(evalJS, 'activating.state === "activated"');
  assert.equal(await evalJS(`caches.keys().then(keys=>keys.includes('glass-scope-%2Fapp%2F-app-core-v104')&&keys.includes('glass-scope-%2Fb%2F-app-core-v106'))`),true);
  assert.equal(await evalJS(`caches.has('glass-scope-%2Fb%2F-app-core-v108')`), true, '正在等待的构建不能被回收');
  offline = true;
  await evalJS(`window.nextWorker = reg.waiting; nextWorker.postMessage({type:'ACTIVATE_UPDATE'})`);
  await waitFor(evalJS, 'nextWorker.state === "activated" && navigator.serviceWorker.controller === nextWorker');
  assert.equal(await evalJS(`caches.has('glass-scope-%2Fb%2F-app-core-v105')`), false, '已退役的构建仍可回收');
  assert.equal(await fetchImage(wallpaperPath), '/b/' + wallpaperPath);
  assert.equal(await fetchImage(iconPath), '/b/' + iconPath);
  assert.deepEqual(imageRequests, ['/b/' + wallpaperPath, '/b/' + iconPath], '跨两次升级后相同图片无需请求网络');
  assert.equal(await fetchImage(changedPath), '/b/' + iconPath, '断网时可以临时使用同一路径的旧指纹图片');
  offline = false;
  assert.equal(await fetchImage(changedPath), '/b/' + changedPath);
  assert.deepEqual(imageRequests, ['/b/' + wallpaperPath, '/b/' + iconPath, '/b/' + changedPath]);
  await send('Page.navigate',{url:origin+'/app/'});
  await waitFor(evalJS,'window.appVersion === 104 && !!navigator.serviceWorker.controller');
  console.log('✅ 激活期间安装下一版，等待构建仍能在断网后接管，退役池按 scope 回收');
  });

  await t.test('断网回退旧图、缺失旧脚本恢复与终版双实例离线重载', async () => {
  await send('Network.enable');
  await evalJS(`caches.open('glass-scope-%2Fapp%2F-app-core-v104').then(cache=>cache.delete('./wallpapers/bg1.avif'))`);
  offline = true;
  await send('Network.emulateNetworkConditions', { offline:true, latency:0, downloadThroughput:0, uploadThroughput:0 });
  const removeOfflineProbe = await addNewDocumentScript(send, 'window.__offlineUpgradeProbe = true;');
  try {
    await send('Page.reload');
    await waitFor(evalJS, 'window.__offlineUpgradeProbe && window.appVersion === 104 && !!navigator.serviceWorker.controller');
  } finally {
    await removeOfflineProbe();
  }
  assert.match(await evalJS("fetch('./wallpapers/bg1.avif').then(r => r.text())"), /image-101/);
  assert.match(await evalJS("fetch('./icons/offline.png').then(r => r.text())"), /image-101/);
  assert.match(await evalJS(`fetch('./${migratedIcon}').then(r => r.text())`), /image-101/, '首次使用指纹地址时可回退旧版固定路径');
  const aliasUrl = origin + '/app/index.html?offline=1';
  await send('Page.navigate', { url: aliasUrl });
  await waitFor(evalJS, `location.href === ${JSON.stringify(aliasUrl)} && window.appVersion === 104 && !!navigator.serviceWorker.controller`);
  console.log('✅ 同一份版本化核心缓存离线支持根路径与 index.html 入口');
  console.log('✅ 新版离线首次使用图片可回退上一版缓存');
  offline = false;
  await send('Network.emulateNetworkConditions', {offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  failApp = true;
  await evalJS(`caches.open('glass-scope-%2Fapp%2F-app-core-v104').then(cache=>cache.delete('./app-builds/app-core-v104.js'))`);
  await send('Page.reload');
  await waitFor(evalJS, `document.querySelector('h1')?.textContent?.includes('本地应用缓存不完整')`);
  failApp = false;
  await evalJS(`document.querySelector('button').click()`);
  await waitFor(evalJS, 'window.appVersion === 104 && !!navigator.serviceWorker.controller && !!window.reg');
  assert.equal(await evalJS('!!reg.waiting'), false);
  console.log('✅ 网络恢复后可补齐同一构建，无需等待发布新版');
  version = 107;
  await evalJS(`caches.open('glass-scope-%2Fapp%2F-app-core-v104').then(cache=>cache.delete('./app-builds/app-core-v104.js'))`);
  await send('Page.reload');
  await waitFor(evalJS, `document.querySelector('h1')?.textContent?.includes('本地应用缓存不完整')`);
  assert.equal(await evalJS(`caches.open('glass-scope-%2Fapp%2F-app-core-v104').then(c=>c.match('./app-builds/app-core-v104.js')).then(r=>!!r)`), false);
  await evalJS(`document.querySelector('button').click()`);
  await waitFor(evalJS, 'window.appVersion === 107 && !!navigator.serviceWorker.controller',18000).catch(async error=>{console.log(await evalJS(`({text:document.body.textContent,app:window.appVersion,url:location.href})`));throw error});
  assert.equal(await evalJS(`window.__GLASS_BUILD_HTML__ === window.__GLASS_BUILD_APP__ && window.__GLASS_BUILD_APP__ === 'app-core-v107'`),true);
  offline=true;
  await send('Network.emulateNetworkConditions', {offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await send('Page.reload');
  await waitFor(evalJS,'window.appVersion === 107 && !!navigator.serviceWorker.controller');
  assert.equal(await evalJS(`window.__GLASS_BUILD_HTML__===window.__GLASS_BUILD_APP__`),true);
  await send('Page.navigate',{url:origin+'/b/'});
  await waitFor(evalJS,'window.appVersion === 108 && !!navigator.serviceWorker.controller');
  console.log('✅ GS-14 缺失旧脚本不污染旧池，恢复页升级完整新版，两个实例均可离线重载');
  console.log('✅ 最后一个旧客户端退出后新版激活，旧核心池清理，新版断网重载可用');
  });
} finally {
  releaseActivation?.();
}
});
