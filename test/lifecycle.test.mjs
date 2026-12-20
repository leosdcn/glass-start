import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectCDP } from './support/cdp.mjs';
import { addNewDocumentScript, createEvaluator, launchSession, waitFor, navigateAndWait, sleep } from './support/helpers.mjs';

/** @param {(expression: string) => Promise<unknown>} evalJS */
async function installCalendarMock(evalJS) {
  await evalJS(`(() => {
    const NativeDate = Date;
    const nativeSetTimeout = window.setTimeout;
    /** @type {Array<() => void>} */
    let greetingCallbacks = [];
    window.setTimeout = function(fn, delay, ...args) {
      if (delay === 4000 && typeof fn === 'function') {
        const cb = () => fn(...args);
        greetingCallbacks.push(cb);
        return greetingCallbacks.length;
      }
      return nativeSetTimeout.call(window, fn, delay, ...args);
    };
    window.finishGreetingTimer = () => {
      if (!greetingCallbacks.length) throw new Error('Expected greeting timer callback');
      const callbacks = greetingCallbacks;
      greetingCallbacks = [];
      for (const cb of callbacks) cb();
    };
    window.setCalendarDate = (month, day) => {
      const now = new NativeDate(2031, month - 1, day, 12).getTime();
      window.Date = class extends NativeDate {
        constructor(...args) { super(...(args.length ? args : [now])); }
        static now() { return now; }
      };
      updateClock();
    };
    window.restoreCalendarDate = () => {
      window.Date = NativeDate;
      window.setTimeout = nativeSetTimeout;
      greetingCallbacks = [];
      updateClock();
    };
  })()`);
}

test('同一问候日刷新或另开标签页不重复展示', async () => {
  const { server, chrome, send, evalJS, cdpPort } = await launchSession();
  try {
    const url = `http://127.0.0.1:${server.port}/`;
    const ready = 'typeof openEditModal === "function" && !document.hidden';
    const christmas = `window.__GLASS_TEST__ = true; window.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [2030, 11, 25, 12])); }
      static now() { return new Date().getTime(); }
    }`;
    // 排在问候的锁请求之后，确保已完成判断。
    const hidden = "navigator.locks.request('christmasGreetingDate', () => dom.christmasGreeting.hidden)";
    const removeMock = await addNewDocumentScript(send, christmas);
    try {
      await navigateAndWait(send, evalJS, url + '?first', ready);
      await waitFor(evalJS, '!dom.christmasGreeting.hidden');
      await navigateAndWait(send, evalJS, url + '?reload', ready);
      assert.equal(await evalJS(hidden), true);
    } finally {
      await removeMock();
    }
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const second = await connectCDP(new WebSocket(targets.find(target => target.id === targetId).webSocketDebuggerUrl));
    try {
      const tab = createEvaluator(second.send);
      await second.send('Page.enable');
      const removeTabMock = await addNewDocumentScript(second.send, christmas);
      try {
        await navigateAndWait(second.send, tab, url, ready);
        assert.equal(await tab(hidden), true);
      } finally {
        await removeTabMock();
      }
    } finally {
      second.close();
      await send('Target.closeTarget', { targetId });
    }
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('圣诞装饰按本地日期和减弱动效偏好显示', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  try {
    await installCalendarMock(evalJS);
    for (const [month, day, snow] of [[11, 24, false], [12, 17, false], [12, 18, true], [12, 23, true]]) {
      assert.deepEqual(await evalJS(`setCalendarDate(${month}, ${day});
        [!dom.christmasSnow.hidden, dom.christmasSnow.childElementCount > 0, !dom.christmasGreeting.hidden]`),
      [snow, snow, false], `${month}/${day}`);
    }
    await evalJS('setCalendarDate(12, 24)');
    await waitFor(evalJS, '!dom.christmasGreeting.hidden');
    assert.deepEqual(await evalJS(`[!dom.christmasSnow.hidden, dom.christmasSnow.childElementCount > 0, !dom.christmasGreeting.hidden, dom.christmasGreeting.dataset.i18n]`),
    [true, true, true, 'ui.merry.christmas'], '12/24');
    assert.equal(await evalJS('getComputedStyle(dom.christmasGreeting).animationName'), 'christmasGreeting');
    assert.equal(await evalJS('getComputedStyle(dom.christmasGreeting).pointerEvents'), 'none');
    await evalJS('finishGreetingTimer()');
    assert.equal(await evalJS('dom.christmasGreeting.hidden'), true);
    await evalJS('switchToNav()');
    await waitFor(evalJS, '!isScreenTransitioning()');
    assert.equal(await evalJS(`setCalendarDate(12, 25); dom.christmasGreeting.hidden`), true, '导航页跨日不消耗当天问候');
    await evalJS('switchToStart()');
    await waitFor(evalJS, '!isScreenTransitioning() && !dom.christmasGreeting.hidden');
    assert.deepEqual(await evalJS(`[!dom.christmasSnow.hidden, dom.christmasSnow.childElementCount > 0, !dom.christmasGreeting.hidden, dom.christmasGreeting.dataset.i18n]`),
    [true, true, true, 'ui.merry.christmas'], '12/25：回到起始页后再次问候');
    await evalJS('finishGreetingTimer()');
    assert.equal(await evalJS('dom.christmasGreeting.hidden'), true);
    assert.deepEqual(await evalJS(`updateClock(); [dom.christmasGreeting.hidden, dom.christmasSnow.hidden]`), [true, false]);
    for (const [month, day, snow] of [[12, 26, true], [12, 31, true]]) {
      assert.deepEqual(await evalJS(`setCalendarDate(${month}, ${day});
        [!dom.christmasSnow.hidden, dom.christmasSnow.childElementCount > 0, dom.christmasGreeting.hidden]`),
      [snow, snow, true], `${month}/${day}`);
    }
    await evalJS('setCalendarDate(1, 1)');
    await waitFor(evalJS, '!dom.christmasGreeting.hidden');
    assert.deepEqual(await evalJS(`[!dom.christmasSnow.hidden, dom.christmasSnow.childElementCount > 0, !dom.christmasGreeting.hidden, dom.christmasGreeting.dataset.i18n]`),
    [true, true, true, 'ui.happy.new.year'], '1/1：元旦显示新年快乐问候');
    await evalJS('finishGreetingTimer()');
    assert.equal(await evalJS('dom.christmasGreeting.hidden'), true);
    for (const [month, day, snow] of [[1, 2, true], [1, 5, true], [1, 6, false]]) {
      assert.deepEqual(await evalJS(`setCalendarDate(${month}, ${day});
        [!dom.christmasSnow.hidden, dom.christmasSnow.childElementCount > 0, dom.christmasGreeting.hidden]`),
      [snow, snow, true], `${month}/${day}`);
    }

    const snowStyle = 'getComputedStyle(dom.christmasSnow.firstElementChild)';
    await evalJS('setCalendarDate(12, 26)');
    assert.equal(await evalJS(`${snowStyle}.animationPlayState`), 'running');
    assert.equal(await evalJS('getComputedStyle(dom.christmasSnow).pointerEvents'), 'none');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await evalJS('getComputedStyle(dom.christmasSnow).display'), 'none');
    assert.equal(await evalJS(`${snowStyle}.animationName`), 'none');
    await evalJS('setCalendarDate(12, 24)');
    await waitFor(evalJS, '!dom.christmasGreeting.hidden');
    assert.equal(await evalJS('getComputedStyle(dom.christmasGreeting).animationName'), 'none');
  } finally {
    await evalJS('window.restoreCalendarDate?.()').catch(() => {});
    await chrome.close();
    await server.close();
  }
});

test('hash #christmas 常驻雪景，问候仍按真实日期', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  try {
    await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/#christmas`,
      'typeof openEditModal === "function" && !!dom.christmasSnow');
    await installCalendarMock(evalJS);
    assert.equal(await evalJS('location.hash'), '#christmas');
    await evalJS('setCalendarDate(6, 1)');
    assert.deepEqual(await evalJS(`[!dom.christmasSnow.hidden, dom.christmasSnow.childElementCount > 0, dom.christmasGreeting.hidden]`),
      [true, true, true], '非圣诞季也常驻雪景，但不弹问候');
    await evalJS('location.hash = ""');
    await waitFor(evalJS, 'dom.christmasSnow.hidden');
    await evalJS('location.hash = "#Christmas"');
    await waitFor(evalJS, '!dom.christmasSnow.hidden');
    await evalJS('setCalendarDate(12, 24)');
    await waitFor(evalJS, '!dom.christmasGreeting.hidden');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await evalJS('setCalendarDate(6, 1)');
    assert.deepEqual(await evalJS(`[getComputedStyle(dom.christmasSnow).display, dom.christmasGreeting.hidden]`),
      ['none', true], 'reduce 下 #christmas 在非问候日无可见效果');
  } finally {
    await evalJS('window.restoreCalendarDate?.()').catch(() => {});
    await chrome.close();
    await server.close();
  }
});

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
    // 使用真实历史返回确认同一文档进入 BFCache，分别覆盖两屏恢复及再次切屏。
    for (const section of ['start', 'nav']) {
      const url = `http://127.0.0.1:${server.port}/`;
      let restored = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        await waitFor(evalJS, `location.href === ${JSON.stringify(url)} && typeof switchToStart === 'function'
          && !!document.querySelector('.bookmark-item')`);
        await evalJS(section === 'nav' ? 'switchToNav()' : 'switchToStart()');
        await waitFor(evalJS, `state.currentSection === '${section}' && !isScreenTransitioning()`);
        const token = await evalJS(`(() => {
          window.__bfcacheToken = Math.random();
          window.__bfcacheRestored = false;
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
          isolated: dom.startSection.inert === (state.currentSection === 'nav') && dom.navSection.inert === (state.currentSection === 'start'),
          top: (state.currentSection === 'start' ? dom.startSection : dom.navSection).getBoundingClientRect().top
        })`);
        assert.equal(restored.token, token);
        assert.equal(restored.section, section);
        break;
      }
      assert.ok(restored.unlocked && restored.isolated && Math.abs(restored.top) < 2, JSON.stringify(restored));
      const nextSection = section === 'start' ? 'nav' : 'start';
      await evalJS(nextSection === 'nav' ? 'switchToNav()' : 'switchToStart()');
      await waitFor(evalJS, `state.currentSection === '${nextSection}' && !isScreenTransitioning()`);
      assert.ok(await evalJS(`Math.abs(dom.${nextSection === 'nav' ? 'navSection' : 'startSection'}.getBoundingClientRect().top) < 2`));
    }
  } finally {
    await chrome.close();
    await server.close();
  }
});
