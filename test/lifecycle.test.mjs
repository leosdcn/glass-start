import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchSession, waitFor, navigateAndWait, sleep } from './support/helpers.mjs';

test('混版应用在初始化前退出，页面只导航一次', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  try {
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `
      if (window === window.top) {
        const key = 'fingerprintProbeLoads';
        sessionStorage.setItem(key, String(Number(sessionStorage.getItem(key)) + 1));
        Object.defineProperty(window, '__GLASS_BUILD_APP__', { get: () => 'mismatched', set() {} });
      }
    ` });
    await send('Page.reload');
    await waitFor(evalJS, `document.readyState === 'complete' && window.__GLASS_BUILD_APP__ === 'mismatched'`);
    assert.equal(await evalJS(`typeof state === 'undefined' && sessionStorage.getItem('fingerprintProbeLoads') === '1'`), true);
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('切换标签页后从起始页原来的快捷书签继续 Tab 导航', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  const tab = async () => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    }
  };
  let otherTab;
  try {
    await evalJS("dom.bookmarks.querySelector('.bookmark-item').focus()");
    await tab();
    const focused = index => `document.activeElement === dom.bookmarks.children[${index}] &&
      document.activeElement.matches(':focus-visible')`;
    assert.equal(await evalJS(focused(1)), true);

    otherTab = await send('Target.createTarget', { url: 'about:blank' });
    await waitFor(evalJS, 'document.hidden');
    await send('Page.bringToFront');
    await waitFor(evalJS, '!document.hidden && document.hasFocus()');
    assert.equal(await evalJS(focused(1)), true);
    await tab();
    assert.equal(await evalJS(focused(2)), true);

    assert.equal(await evalJS(`(() => {
      const writes = [];
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (this === sessionStorage && key === 'startpage_section') writes.push(value);
        return setItem.call(this, key, value);
      };
      try {
        navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
      } finally {
        Storage.prototype.setItem = setItem;
      }
      return writes.length;
    })()`), 0, 'Worker 接管不会重新应用已稳定的屏幕状态');
  } finally {
    if (otherTab) await send('Target.closeTarget', { targetId: otherTab.targetId });
    await chrome.close();
    await server.close();
  }
});

test('两种切屏模式均在主脚本执行前恢复导航位置，接管时不补播过渡', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  let paused;
  const stopPausing = send('Fetch.requestPaused', event => { paused = event; });
  const layout = () => evalJS(`(() => {
    const nav = document.getElementById('navSection');
    const start = document.getElementById('startSection');
    return {
      screen: document.documentElement.dataset.screen,
      mode: document.documentElement.dataset.transitionMode,
      top: nav.getBoundingClientRect().top,
      visibility: getComputedStyle(nav).visibility,
      startTransform: getComputedStyle(start).transform
    };
  })()`);
  try {
    await send('Network.enable');
    await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/app-builds/*.js' }] });
    for (const mode of ['sheet', 'classic']) {
      await evalJS(`sessionStorage.setItem('startpage_section', 'nav');
        localStorage.setItem('hasDiscoveredNav', '1');
        ${mode === 'sheet' ? "localStorage.removeItem('glass_transition_mode')" : "localStorage.setItem('glass_transition_mode', 'classic')"};`);
      paused = undefined;
      await send('Page.reload');
      await waitFor(() => !!paused, 'deferred app request paused', 10000);
      await waitFor(evalJS, `document.readyState === 'interactive' && !!document.getElementById('navSection') && typeof state === 'undefined'`);
      const before = await layout();
      assert.equal(before.screen, 'nav');
      assert.equal(before.mode, mode);
      assert.ok(Math.abs(before.top) < 1);
      assert.equal(before.visibility, 'visible');
      assert.equal(await evalJS(`getComputedStyle(document.getElementById('scrollDownHint')).visibility`), 'hidden');
      assert.deepEqual(await evalJS(`(() => {
        const hintIcon = document.querySelector('#scrollDownHint .scroll-hint');
        const colon = document.querySelector('.clock-colon');
        return [
          hintIcon?.getAnimations().length,
          hintIcon ? getComputedStyle(hintIcon).willChange : null,
          colon ? getComputedStyle(colon).willChange : null
        ];
      })()`), [0, 'auto', 'auto']);
      assert.equal(await evalJS(`getComputedStyle(document.getElementById('navSection')).transitionProperty`), 'none');
      if (mode === 'sheet') {
        await sleep(1600); // 旧实现会在主脚本到达前撤掉预渲染状态。
        assert.deepEqual(await layout(), before);
        assert.equal(await evalJS(`document.documentElement.classList.contains('screen-restoring')`), true);
      }
      await send('Fetch.continueRequest', { requestId: paused.requestId });
      await waitFor(evalJS, `document.readyState === 'complete' && typeof state !== 'undefined' && state.currentSection === 'nav'`);
      assert.deepEqual(await layout(), before);
      assert.equal(await evalJS(`!document.documentElement.classList.contains('screen-restoring') &&
        dom.startSection.inert && !dom.navSection.inert && dom.navSection.getAnimations().length === 0`), true);
    }
  } finally {
    stopPausing();
    await chrome.close();
    await server.close();
  }
});

test('页面切换状态、无障碍隔离与 BFCache 恢复 (浏览器回归)', async () => {
  const { server, chrome, send, evalJS } = await launchSession(0, {
    '/bfcache-away.html': '<!doctype html><title>BFCache round trip</title>'
  });
  try {
    const bfcacheMisses = [];
    send('Page.backForwardCacheNotUsed', event => bfcacheMisses.push(event));
    await waitFor(evalJS, '!document.querySelector(".fade-in")');
    const ensureRestoreObserver = () => evalJS(`(() => {
      if (!window.__restoreChanges) {
        window.__restoreChanges = [];
        new MutationObserver(records => {
          for (const record of records) {
            if ((record.oldValue || '').split(/\\s+/).includes('screen-restoring') || document.documentElement.classList.contains('screen-restoring')) window.__restoreChanges.push(true);
          }
        }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
      }
    })()`);
    await ensureRestoreObserver();
    // 非 Chrome 路径仅验证项目 CSS 策略，不模拟其他浏览器引擎。
    for (const chromeCSS of [true, false]) {
      await evalJS(`document.documentElement.classList.toggle('is-chrome', ${chromeCSS})`);
      for (const event of ['pageshow', 'visibilitychange']) {
        for (const section of ['nav', 'start']) {
          await evalJS(section === 'nav' ? 'switchToNav()' : 'switchToStart()');
          await waitFor(evalJS, `state.currentSection === '${section}' && !isScreenTransitioning()`);
          await evalJS(`(() => {
            dom.startSection.style.transition = 'none';
            dom.startSection.style.transform = 'translateY(123px)';
            dom.clock.classList.add('fade-in', 'is-clicked', 'dragging');
            ${event === 'pageshow' ? "window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))" : "document.dispatchEvent(new Event('visibilitychange'))"};
          })()`);
          const result = await evalJS(`({
            section: state.currentSection,
            unlocked: !isScreenTransitioning(),
            inlineLayers: [dom.startSection.style.willChange, dom.navSection.style.willChange],
            layers: [getComputedStyle(dom.startSection).willChange, getComputedStyle(dom.navSection).willChange],
            clean: !dom.startSection.style.transition && !dom.startSection.style.transform && !dom.clock.matches('.fade-in,.is-clicked,.dragging'),
            isolated: dom.startSection.inert === (state.currentSection === 'nav') && dom.navSection.inert === (state.currentSection === 'start'),
            layout: (state.currentSection === 'start' ? dom.startSection : dom.navSection).getBoundingClientRect().top
          })`);
          assert.equal(result.section, section);
          assert.deepEqual(result.inlineLayers, ['', '']);
          assert.deepEqual(result.layers, [chromeCSS ? 'transform' : 'auto', chromeCSS ? 'transform' : 'auto']);
          assert.ok(result.unlocked && result.clean && result.isolated, JSON.stringify(result));
          assert.ok(Math.abs(result.layout) < 2, JSON.stringify(result));

          // 新标签页切回走 visibilitychange；返回后再次切屏仍须保留合成提示。
          const nextSection = section === 'start' ? 'nav' : 'start';
          const transition = await evalJS(`(() => {
            ${nextSection === 'nav' ? 'switchToNav()' : 'switchToStart()'};
            return {
              active: document.body.classList.contains('is-screen-transitioning'),
              startLayer: getComputedStyle(dom.startSection).willChange,
              navLayer: getComputedStyle(dom.navSection).willChange
            };
          })()`);
          assert.ok(transition.active, JSON.stringify(transition));
          assert.equal(transition.startLayer, 'transform');
          assert.equal(transition.navLayer, 'transform');
          await waitFor(evalJS, `state.currentSection === '${nextSection}' && !isScreenTransitioning()`);
          assert.equal(await evalJS('document.body.classList.contains("is-screen-transitioning")'), false);
          assert.equal(await evalJS('getComputedStyle(dom.navSection).willChange'), chromeCSS ? 'transform' : 'auto');
        }
      }
      // 使用真实历史返回确认同一文档进入 BFCache，分别覆盖两屏恢复及再次切屏。
      for (const section of ['start', 'nav']) {
        const url = `http://127.0.0.1:${server.port}/`;
        let restored = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          // BFCache 未命中会重新加载页面，下一次尝试须恢复观察器、CSS 模式和目标屏幕。
          await waitFor(evalJS, `location.href === ${JSON.stringify(url)} && typeof switchToStart === 'function'
            && !!document.querySelector('.bookmark-item')`);
          await ensureRestoreObserver();
          await evalJS(`document.documentElement.classList.toggle('is-chrome', ${chromeCSS});
            ${section === 'nav' ? 'switchToNav()' : 'switchToStart()'}`);
          await waitFor(evalJS, `state.currentSection === '${section}' && !isScreenTransitioning()`);
          const token = await evalJS(`(() => {
            window.__bfcacheToken = Math.random();
            window.__bfcacheRestored = false;
            if (window.__bfcacheScreenWrites === undefined) {
              const originalSetItem = Storage.prototype.setItem;
              Storage.prototype.setItem = function(key, value) {
                if (this === sessionStorage && key === 'startpage_section') window.__bfcacheScreenWrites++;
                return originalSetItem.call(this, key, value);
              };
              const { get } = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
              Object.defineProperty(document.documentElement, 'offsetHeight', { get() {
                window.__bfcacheLayoutReads++;
                return get.call(this);
              }});
            }
            window.__bfcacheScreenWrites = 0;
            window.__bfcacheLayoutReads = 0;
            window.addEventListener('pageshow', event => { window.__bfcacheRestored = event.persisted; }, { once: true });
            return __bfcacheToken;
          })()`);
          await navigateAndWait(send, evalJS, url + 'bfcache-away.html');
          const history = await send('Page.getNavigationHistory');
          await send('Page.navigateToHistoryEntry', { entryId: history.entries[history.currentIndex - 1].id });
          try {
            await waitFor(evalJS, `location.href === ${JSON.stringify(url)} && window.__bfcacheRestored === true`, 10000);
          } catch (error) {
            if (attempt === 1) {
              throw new Error('BFCache restore failed: ' + JSON.stringify(bfcacheMisses), { cause: error });
            }
            continue;
          }
          restored = await evalJS(`({
            token: __bfcacheToken, section: state.currentSection, unlocked: !isScreenTransitioning(),
            writes: __bfcacheScreenWrites,
            layoutReads: __bfcacheLayoutReads,
            inlineLayers: [dom.startSection.style.willChange, dom.navSection.style.willChange],
            layers: [getComputedStyle(dom.startSection).willChange, getComputedStyle(dom.navSection).willChange],
            isolated: dom.startSection.inert === (state.currentSection === 'nav') && dom.navSection.inert === (state.currentSection === 'start'),
            top: (state.currentSection === 'start' ? dom.startSection : dom.navSection).getBoundingClientRect().top
          })`);
          assert.equal(restored.token, token);
          assert.equal(restored.section, section);
          assert.equal(restored.writes, 0, '屏幕未变化时恢复不重复写入 SessionStorage');
          assert.equal(restored.layoutReads, 0, '稳定屏幕恢复不强制提交整页布局');
          break;
        }
        assert.ok(restored.unlocked && restored.isolated && Math.abs(restored.top) < 2, JSON.stringify(restored));
        assert.deepEqual(restored.inlineLayers, ['', '']);
        assert.deepEqual(restored.layers, [chromeCSS ? 'transform' : 'auto', chromeCSS ? 'transform' : 'auto']);
        const nextSection = section === 'start' ? 'nav' : 'start';
        await evalJS(nextSection === 'nav' ? 'switchToNav()' : 'switchToStart()');
        assert.equal(await evalJS('getComputedStyle(dom.startSection).willChange'), 'transform');
        await waitFor(evalJS, `state.currentSection === '${nextSection}' && !isScreenTransitioning()`);
        assert.ok(await evalJS(`Math.abs(dom.${nextSection === 'nav' ? 'navSection' : 'startSection'}.getBoundingClientRect().top) < 2`));
      }
    }
    assert.equal(await evalJS('(window.__restoreChanges || []).length'), 0);
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('已发现导航停止提示层合成与隐藏弹窗图标惰性加载', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  try {
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('hasDiscoveredNav', '1');` });
    await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/`, 'typeof openEditModal === "function"');
    const idleCheck = await evalJS(`(() => {
      const hint = document.getElementById('scrollDownHint');
      const hintIcon = hint?.querySelector('.scroll-hint');
      const modalImgs = [...document.querySelectorAll('#tabData img')];
      const fetchedUrls = new Set(performance.getEntriesByType('resource').map(r => r.name));
      return {
        hintHidden: hint ? getComputedStyle(hint).visibility === 'hidden' : false,
        hintAnimCount: hintIcon?.getAnimations().length,
        hintWillChange: hintIcon ? getComputedStyle(hintIcon).willChange : null,
        modalImgsLazy: modalImgs.length === 2 && modalImgs.every(img => img.loading === 'lazy'),
        modalImgsFetchedOnStart: modalImgs.some(img => fetchedUrls.has(img.src))
      };
    })()`);
    assert.deepEqual(idleCheck, {
      hintHidden: true,
      hintAnimCount: 0,
      hintWillChange: 'auto',
      modalImgsLazy: true,
      modalImgsFetchedOnStart: false
    });

    await evalJS(`(async () => {
      await openEditModal();
      document.getElementById('tab-btn-data').click();
    })()`);
    await waitFor(evalJS, `[...document.querySelectorAll('#tabData img')].every(img => img.complete && img.naturalWidth > 0)`);
    console.log('✅ 已发现导航停用提示子动画并释放合成层；隐藏弹窗图标惰性加载且打开数据页后正常渲染');
  } finally {
    await chrome.close();
    await server.close();
  }
});
