/** 验证 CSP、响应头、产物完整性、防嵌套与首屏缓存注入防护。 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { DIST_DIR as DIST } from './support/server.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

test('网页 CSP 先于所有脚本，逐段匹配内联脚本的实际内容', () => {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(policy && policy.index < html.indexOf('<script'));
  const sources = policy[1].split(';').map(part => part.trim()).find(part => part.startsWith('script-src '));
  assert.ok(sources);
  for (const [, attrs, content] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const hash = createHash('sha256').update(content).digest('base64');
    assert.ok(sources.includes(`'sha256-${hash}'`), `缺少内联脚本哈希 ${hash}`);
  }
});

test('dist/ 产物完整性与 Cache-Control 标头规则', () => {
  if (!existsSync(DIST)) {
    throw new Error('dist/ 目录不存在 —— 请先执行 npm run build');
  }

  // 1.1 文件完整性
  const requiredFiles = ['index.html', 'sw.js', '_headers', 'robots.txt', 'wallpapers/bg1.avif', 'LICENSE.txt', 'SOURCE.txt'];
  const missingFiles = requiredFiles.filter(f => !existsSync(join(DIST, f)));
  assert.equal(missingFiles.length, 0, `缺少文件: ${missingFiles.join(', ')}`);

  assert.ok(existsSync(join(DIST, 'LICENSE.txt')) && existsSync(join(DIST, 'SOURCE.txt')));
  assert.equal(readFileSync(join(DIST, 'LICENSE.txt'), 'utf-8'), readFileSync(join(ROOT, 'LICENSE'), 'utf-8'));
  assert.ok(readFileSync(join(DIST, 'SOURCE.txt'), 'utf-8').includes('https://github.com/leosdcn/glass-start'));

  // 生产页面包含双屏布局与输入字号样式
  const builtHtml = readFileSync(join(DIST, 'index.html'), 'utf-8');
  const inlineCss = [...builtHtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)]
    .map(match => match[1]).join('\n');
  assert.ok(inlineCss.includes('#startSection') && inlineCss.includes('#navSection') && inlineCss.includes('.text-base'),
    `内嵌 CSS 必须包含布局与字号声明 (${Buffer.byteLength(inlineCss)} bytes)`);

  // 1.2 响应头解析
  function parseHeadersFile(content) {
    const rules = {};
    let currentPath = null;
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (trimmed.startsWith('/')) {
        currentPath = trimmed;
        if (!rules[currentPath]) rules[currentPath] = {};
      } else if (currentPath && trimmed.includes(':')) {
        const idx = trimmed.indexOf(':');
        const key = trimmed.slice(0, idx).trim().toLowerCase();
        const val = trimmed.slice(idx + 1).trim();
        rules[currentPath][key] = val;
      }
    }
    return rules;
  }

  const headersPath = join(DIST, '_headers');
  assert.ok(existsSync(headersPath), '缺少 dist/_headers');
  const headersContent = readFileSync(headersPath, 'utf-8');
  const rules = parseHeadersFile(headersContent);
  assert.equal(rules['/image-builds/*']['cache-control'], 'public, max-age=31536000, immutable');
  const indexCc = rules['/index.html']?.['cache-control'] || '';
  const rootCc = rules['/']?.['cache-control'] || '';
  const swCc = rules['/sw.js']?.['cache-control'] || '';
  const appCc = rules['/app-builds/*']?.['cache-control'] || '';
  const manifestCc = rules['/manifest.json']?.['cache-control'] || '';
  const iconCc = rules['/apple-touch-icon.png']?.['cache-control'] || '';
  const validNoCache = [indexCc, rootCc, swCc, manifestCc].every(cc => cc.includes('max-age=0'));
  const validWp = ['wallpapers', 'icons'].every(dir => { const cc = rules['/' + dir + '/*']?.['cache-control'] || ''; return cc.includes('max-age=0') && cc.includes('must-revalidate') && !cc.includes('immutable'); });
  const validIcon = iconCc.includes('max-age=604800');
  const srcHeadersContent = readFileSync(join(ROOT, 'public', '_headers'), 'utf-8');
  const webPolicy = readFileSync(join(DIST, 'index.html'), 'utf8')
    .match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.ok(webPolicy);
  const scriptSrc = webPolicy.split(';').map(part => part.trim()).find(part => part.startsWith('script-src ')) || '';
  assert.equal(scriptSrc.includes("'unsafe-inline'"), false, 'script-src 应使用内容哈希而非 unsafe-inline');
  assert.match(scriptSrc, /'sha256-[A-Za-z0-9+/=]+'/, 'script-src 必须包含内联脚本 sha256 哈希');
  assert.equal(rules['/*']['content-security-policy'], webPolicy + "; frame-ancestors 'self'; upgrade-insecure-requests");
  const syncOk = srcHeadersContent.replace('{{WEB_CSP}}', rules['/*']['content-security-policy']).trim() === headersContent.trim();
  assert.ok(validNoCache && appCc.includes('immutable') && validWp && validIcon && syncOk, 'Cache-Control 头配置合规');
});

test('防 iframe 恶意嵌套点击劫持 (Frame-Busting)', () => {
  for (const file of [join(ROOT, 'src', 'index.html'), join(DIST, 'index.html')]) {
    const html = readFileSync(file, 'utf-8');
    const script = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
      .find(match => match[1].includes('window.top'))?.[1];
    assert.ok(script, `${file} 缺少防嵌套脚本`);
    for (const blocked of [false, true]) {
      let replaced;
      const top = {
        get location() {
          if (blocked) throw new Error('cross-origin frame');
          return { replace: url => { replaced = url; } };
        }
      };
      const document = { documentElement: { style: {} } };
      vm.runInNewContext(script, { window: { top, self: {}, location: { href: 'https://start.test/' } }, document });
      assert.equal(replaced, blocked ? undefined : 'https://start.test/');
      assert.equal(document.documentElement.style.display, blocked ? 'none' : undefined);
    }
  }
});

test('天气首屏安全显示缓存图标并恢复温标', () => {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const script = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
    .find(match => match[1].includes('glass_weather_cache'))?.[1];
  assert.ok(script);
  for (const [icon, tempUnit, expectedTemp] of [
    ['x" onerror="window.__injected=1" data-x=".svg', null, '20°'],
    ['__proto__', '"F"', '68°'],
    ['☀️', 'F', '68°'],
    ['./icons/emoji/sun_behind_small_cloud.svg', null, '20°']
  ]) {
    const elements = Object.fromEntries(['weatherIcon', 'weatherTemp', 'weatherCity', 'weatherBtn']
      .map(id => [id, { textContent: '', innerHTML: '', dataset: {}, getAttribute() {}, setAttribute() {}, removeAttribute() {} }]));
    vm.runInNewContext(script, {
      localStorage: { getItem: key => key === 'glass_weather_cache'
        ? JSON.stringify({ current: {temp:20, icon}, location: {name:'测试'} }) : tempUnit },
      document: { getElementById: id => elements[id] },
      window: { __GLASS_I18N__: { locale: 'en', messages: { en: {} } } }
    });
    assert.equal(elements.weatherTemp.textContent, expectedTemp);
    if (icon === '☀️' || icon.startsWith('./icons/')) {
      assert.match(elements.weatherIcon.innerHTML, /<img /);
    } else {
      assert.equal(elements.weatherIcon.innerHTML, '', '异常缓存只能作为文字显示');
      assert.equal(elements.weatherIcon.textContent, icon);
    }
  }
});
