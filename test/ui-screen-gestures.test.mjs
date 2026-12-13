/** 验证双屏切换、输入保护、滚轮与触屏手势。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addNewDocumentScript, launchSession, navigateAndWait, tyOf, pressKey, waitFor } from './support/helpers.mjs';

test('双屏手势与键盘切屏交互套件', async t => {
  const { server, chrome, send, evalJS } = await launchSession();
  t.after(async () => {
    await chrome.close();
    await server.close();
  });
  await waitFor(evalJS, 'typeof isScreenTransitioning === "function"');

  const press = (key) => pressKey(evalJS, key);
  const section = async () => evalJS(`document.getElementById('startSection').getAttribute('aria-hidden') === 'true' ? 'nav' : 'start'`);
  const focus = async () => evalJS(`document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : 'none'`);
  const waitForScreen = target => waitFor(evalJS, `state.currentSection === '${target}' && !isScreenTransitioning() && (() => {
    const el = document.getElementById('${target}Section');
    const t = el ? getComputedStyle(el).transform : '';
    return !t || t === 'none' || Math.abs(new DOMMatrixReadOnly(t).m42) < 2;
  })()`);
  const nearZero = value => value !== null && Math.abs(value) < 2;
  const nativeKey = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
    }
  };

  await t.test('双屏切屏状态机与键盘导航闭环', async () => {
    const init = await evalJS(`(() => {
      const s = document.getElementById('startSection'), n = document.getElementById('navSection');
      return {
        scrollY: window.scrollY,
        startTransform: getComputedStyle(s).transform,
        navTransform: getComputedStyle(n).transform,
        startAria: s.getAttribute('aria-hidden'),
        navAria: n.getAttribute('aria-hidden'),
        gearInteractive: getComputedStyle(document.getElementById('editBookmarksBtn')).pointerEvents !== 'none',
      };
    })()`);
    const initValid = init.scrollY === 0 && (init.startTransform === 'none' || init.startTransform === 'matrix(1, 0, 0, 1, 0, 0)')
      && tyOf(init.navTransform) > 599 && init.navAria === 'true' && init.startAria !== 'true' && init.gearInteractive;
    assert.ok(initValid, '初始状态合规');

    await evalJS('dom.scrollDownHint.click()'); await waitForScreen('nav');
    const navState = await evalJS(`(() => {
      const s = document.getElementById('startSection'), n = document.getElementById('navSection');
      return {
        scrollY: window.scrollY,
        startTransform: getComputedStyle(s).transform,
        target: document.documentElement.dataset.screen,
        navTransform: getComputedStyle(n).transform,
        navAria: n.getAttribute('aria-hidden'),
        gearInteractive: getComputedStyle(document.getElementById('editBookmarksBtn')).pointerEvents !== 'none',
      };
    })()`);
    const navValid = nearZero(tyOf(navState.navTransform)) && navState.scrollY === 0 && navState.target === 'nav'
      && navState.navAria !== 'true' && !navState.gearInteractive;
    assert.ok(navValid, '切至 Nav 状态合规');

    await evalJS('window.switchToStart()'); await waitForScreen('start');
    const focusAfterStart = await focus();
    await press('ArrowDown'); await waitForScreen('nav');
    assert.equal(await section(), 'nav');

    await evalJS('window.switchToStart()'); await waitForScreen('start');
    await press('g');
    await waitFor(evalJS, 'document.activeElement?.id === "searchInput"');
    assert.equal(await focus(), 'searchInput');

    await evalJS('window.switchToStart()'); await waitForScreen('start');
    await evalJS(`(async () => {
      document.activeElement && document.activeElement.blur && document.activeElement.blur();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true, cancelable: true }));
    })()`);
    await waitForScreen('nav');
    assert.equal(await evalJS('document.documentElement.dataset.screen === "nav"'), true);
    assert.equal(focusAfterStart, 'BODY');

    for (const [key, keyCode] of [['ArrowDown', 40], ['PageDown', 34]]) {
      await evalJS('switchToStart()'); await waitForScreen('start');
      await evalJS('dom.searchInput.focus()');
      await nativeKey(key, keyCode); await waitForScreen('nav');
      const contentFocused = (await focus()) === 'navContent';
      // 浏览器原生滚动不在 getAnimations() 中，等向下滚动结束再反向按键。
      await evalJS(`window.__navScrollEnded = false;
        dom.navContent.addEventListener('scrollend', () => { window.__navScrollEnded = true; }, { once: true })`);
      try {
        await nativeKey('ArrowDown', 40);
        await waitFor(evalJS, 'window.__navScrollEnded && dom.navContent.scrollTop > 0');
      } finally {
        await evalJS('delete window.__navScrollEnded');
      }
      const scrollTop = await evalJS('dom.navContent.scrollTop');
      await nativeKey('ArrowUp', 38);
      await waitFor(evalJS, `dom.navContent.scrollTop < ${scrollTop}`);
      assert.ok(contentFocused && (await section()) === 'nav', `${key} 从搜索框切屏后无需点击即可上下滚动`);
    }
  });

  await t.test('键盘方向键在联想、弹窗与侧栏顶端的输入保护', async () => {
    await evalJS('window.switchToStart()'); await waitForScreen('start');
    await evalJS(`(function(){
      const i = document.getElementById('searchInput');
      i.focus();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(i, 'git');
      i.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(evalJS, 'document.querySelectorAll("#suggestionMenu .suggestion-item").length > 0');
    await press('ArrowDown');
    await waitFor(evalJS, 'document.querySelector("#suggestionMenu .suggestion-item.active") !== null');
    assert.equal(await section(), 'start', '联想菜单展开时 ArrowDown 不触发切屏');
    await press('Escape');
    await waitFor(evalJS, '!document.getElementById("suggestionMenu").classList.contains("active") && OverlayStack.isEmpty()');

    await evalJS('window.switchToNav()'); await waitForScreen('nav');
    await evalJS('window.switchToStart()'); await waitForScreen('start');
    await evalJS('document.getElementById("editBookmarksBtn").click()');
    await waitFor(evalJS, 'OverlayStack.top()?.id === "editModal"');
    await evalJS(`document.querySelector('.edit-row-card input').focus()`);
    await press('ArrowDown');
    await waitFor(evalJS, '!isScreenTransitioning() && state.currentSection === "start"');
    assert.equal(await section(), 'start', '弹窗输入框内 ArrowDown 不触发切屏');
    await evalJS('document.getElementById("cancelEditBtn").click()');
    await waitFor(evalJS, '!document.getElementById("editModal").open && OverlayStack.isEmpty()');

    await evalJS('window.switchToNav()'); await waitForScreen('nav');
    await evalJS('document.getElementById("navContent").scrollTop = 0');
    await waitFor(evalJS, 'document.getElementById("navContent").scrollTop === 0');
    await evalJS('dom.sidebarList.firstElementChild.focus()');
    await nativeKey('ArrowUp', 38);
    assert.equal(await section(), 'nav', '侧栏处理的 ArrowUp 不应返回首页');
    assert.equal(await evalJS('document.activeElement === dom.sidebarList.lastElementChild'), true);
    await nativeKey('Home', 36);
    assert.equal(await section(), 'nav', '侧栏处理的 Home 不应返回首页');
    assert.equal(await evalJS('document.activeElement === dom.sidebarList.firstElementChild'), true);
    await waitFor(evalJS, 'dom.navContent.scrollTop === 0');
    await evalJS('document.activeElement && document.activeElement.blur()');
    await press('ArrowUp'); await waitForScreen('start');
    assert.equal(await section(), 'start', 'Nav 顶端 ArrowUp 返回 Start');
  });

  await t.test('滚轮与触屏手势切屏及横向轻扫拦截', async () => {
    await waitFor(evalJS, '!isScreenTransitioning() && OverlayStack.isEmpty()');
    await evalJS(`(function(){
      document.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, cancelable: true }));
      setTimeout(() => document.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, cancelable: true })), 30);
    })()`); await waitForScreen('nav');
    assert.ok(nearZero(tyOf(await evalJS('getComputedStyle(document.getElementById("navSection")).transform'))));

    await evalJS('switchToStart()'); await waitForScreen('start');

    await evalJS(`(function(){
      const tc = (y) => new Touch({ identifier: 1, target: document.body, clientX: 0, clientY: y });
      document.dispatchEvent(new TouchEvent('touchstart', { touches: [tc(400)], cancelable: true }));
      document.dispatchEvent(new TouchEvent('touchmove', { touches: [tc(260)], cancelable: true }));
      document.dispatchEvent(new TouchEvent('touchend', { changedTouches: [tc(260)], cancelable: true }));
    })()`); await waitForScreen('nav');
    assert.ok(nearZero(tyOf(await evalJS('getComputedStyle(document.getElementById("navSection")).transform'))));

    await evalJS('window.switchToStart()'); await waitForScreen('start');
    const flick = async (from, to, target) => {
      await evalJS(`(async () => {
        const tc = y => new Touch({ identifier: 2, target: document.body, clientX: 0, clientY: y });
        document.getElementById('navContent').scrollTop = 0;
        document.dispatchEvent(new TouchEvent('touchstart', { touches: [tc(${from})], cancelable: true }));
        await new Promise(resolve => setTimeout(resolve, 50));
        document.dispatchEvent(new TouchEvent('touchend', { changedTouches: [tc(${to})], cancelable: true }));
      })()`);
      await waitForScreen(target);
    };
    await flick(300, 270, 'nav');
    assert.ok(nearZero(tyOf(await evalJS('getComputedStyle(dom.navSection).transform'))));
    await flick(270, 300, 'start');
    assert.ok(nearZero(tyOf(await evalJS('getComputedStyle(dom.startSection).transform'))));

    for (const target of ['start', 'nav']) {
      if (target === 'nav') { await evalJS('switchToNav()'); await waitForScreen('nav'); }
      const horizontal = await evalJS(`(() => {
        const from = ${target === 'start' ? 400 : 360};
        const to = ${target === 'start' ? 360 : 400};
        const touch = (x, y) => new Touch({ identifier: 3, target: document.body, clientX: x, clientY: y });
        dom.navContent.scrollTop = 0;
        document.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(10, from)], cancelable: true }));
        document.dispatchEvent(new TouchEvent('touchmove', { touches: [touch(310, to)], cancelable: true }));
        document.dispatchEvent(new TouchEvent('touchend', { changedTouches: [touch(310, to)], cancelable: true }));
        return { section: state.currentSection, transitioning: isScreenTransitioning() };
      })()`);
      assert.ok(horizontal.section === target && !horizontal.transitioning, `${target} 屏横向轻扫不误切屏`);
    }
  });
});

test('Chrome 触摸滚动与输入能力变化', async t => {
    const {server,chrome,send,evalJS} = await launchSession();
    try {
        await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
        await send('Emulation.setTouchEmulationEnabled',{enabled:true});
        await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/?touch=1`,
            'typeof switchToNav === "function" && !!document.querySelector(".bookmark-item")');
        const blockingMoves = async expression => {
            const {result} = await send('Runtime.evaluate',{expression});
            const {listeners} = await send('DOMDebugger.getEventListeners',{objectId:result.objectId});
            return listeners.filter(listener=>listener.type==='touchmove' && !listener.passive).length;
        };
        assert.equal(await blockingMoves('document'),0,'document 上没有非被动 touchmove');
        const touchReads = await evalJS(`(() => {
            const target = dom.startSection;
            const point = new Touch({identifier:1,target,clientX:195,clientY:600});
            target.dispatchEvent(new TouchEvent('touchstart', {bubbles:true,touches:[point]}));
            const move = new TouchEvent('touchmove', {bubbles:true,cancelable:true,touches:[point]});
            const touches = move.touches;
            let reads = 0;
            Object.defineProperty(move, 'touches', {get:() => { reads++; return touches; }});
            target.dispatchEvent(move);
            target.dispatchEvent(new TouchEvent('touchcancel', {bubbles:true}));
            return reads;
        })()`);
        assert.equal(touchReads, 2, '局部监听处理后，冒泡到 document 的同一事件不再判定');
        const touch = (type,y) => send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x:195,y}]});
        await touch('touchStart',600);
        await touch('touchMove',480);
        await touch('touchEnd');
        await waitFor(evalJS,'state.currentSection === "nav" && !isScreenTransitioning()');
        assert.equal(await blockingMoves('document'),0);

        await evalJS("dom.navContent.style.scrollBehavior='auto';dom.navContent.scrollTop=400");
        await waitFor(evalJS,'dom.navContent.scrollTop===400');
        await waitFor(async()=>await blockingMoves('dom.navContent')===0,'true');
        await touch('touchStart',450);
        await evalJS(`window.__nativeScrollEnded=false;dom.navContent.addEventListener('scrollend',()=>{__nativeScrollEnded=true},{once:true})`);
        await touch('touchMove',520);
        await touch('touchMove',580);
        await touch('touchEnd');
        await waitFor(evalJS,'dom.navContent.scrollTop<380');
        assert.equal(await evalJS('state.currentSection'),'nav');
        // 等待原生惯性结束，再验证新一轮顶部下滑。
        await waitFor(evalJS,'window.__nativeScrollEnded');
        await evalJS('dom.navContent.scrollTop=0');
        await waitFor(evalJS,'dom.navContent.scrollTop===0');
        // scrollTop 写入先于异步 scroll 事件，落指前须确认顶部取消滚动的监听已恢复。
        await waitFor(async()=>await blockingMoves('dom.navContent')===1,'true');
        await evalJS(`window.__preventedTouch=false;document.addEventListener('touchmove',e=>{if(e.defaultPrevented)__preventedTouch=true},{passive:true})`);
        await touch('touchStart',350);
        await touch('touchMove',480);
        await touch('touchEnd');
        await waitFor(evalJS,'state.currentSection === "start" && !isScreenTransitioning()');
        assert.equal(await evalJS('__preventedTouch'),true,'顶部返回的真实 touchmove 仍能阻止默认滚动');
        assert.equal(await blockingMoves('document'),0);
        console.log('✅ 无全局触摸阻塞监听；中间原生滚动释放局部监听，真实上滑/顶部下滑仍能切屏并取消默认滚动');

        // 取消与多指之后，新的单指手势仍能独立工作。
        await touch('touchStart',600);await touch('touchCancel');
        assert.equal(await evalJS('state.currentSection'),'start');
        await touch('touchStart',600);
        await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:195,y:600,id:0},{x:240,y:600,id:1}]});
        await touch('touchEnd');
        assert.equal(await blockingMoves('document'),0);
        assert.equal(await evalJS('state.currentSection'),'start');

        await t.test('触屏模式切回鼠标后恢复卡片倾斜', async () => {
            await evalJS('switchToNav()');await waitFor(evalJS,'!isScreenTransitioning()');
            // 页面在纯触屏模式启动，此后接入鼠标，无需刷新即可启用倾斜。
            await send('Emulation.clearDeviceMetricsOverride');
            await send('Emulation.setTouchEmulationEnabled',{enabled:false});
            await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:200,y:200});
            let cdpRestored = false;
            try {
                await waitFor(evalJS, "matchMedia('(hover:hover) and (pointer:fine)').matches", 500);
                cdpRestored = true;
            } catch {}
            let removeMediaProbe;
            try {
                if (!cdpRestored) {
                    // 无物理指针设备的 headless Linux 容器关闭触摸仿真后仍上报无鼠标；
                    // 改由可控 MediaQueryList 代理验证同一套能力切换与事件清理逻辑。
                    removeMediaProbe = await addNewDocumentScript(send, `(() => {
                        const nativeMatchMedia = window.matchMedia.bind(window);
                        let hoverFine = false;
                        const listeners = new Set();
                        const mql = {
                            media: '(hover: hover) and (pointer: fine)',
                            get matches() { return hoverFine; },
                            onchange: null,
                            addEventListener(type, fn) { if (type === 'change' && typeof fn === 'function') listeners.add(fn); },
                            removeEventListener(type, fn) { listeners.delete(fn); },
                            addListener(fn) { this.addEventListener('change', fn); },
                            removeListener(fn) { this.removeEventListener('change', fn); },
                            dispatchEvent(ev) { listeners.forEach(fn => fn.call(this, ev)); return true; }
                        };
                        window.matchMedia = query => /\\(\\s*hover\\s*:\\s*hover\\s*\\)\\s+and\\s+\\(\\s*pointer\\s*:\\s*fine\\s*\\)/i.test(query)
                            ? mql : nativeMatchMedia(query);
                        window.__setHoverFine = next => {
                            hoverFine = Boolean(next);
                            const event = new MediaQueryListEvent('change', { media: mql.media, matches: hoverFine });
                            mql.onchange?.(event);
                            mql.dispatchEvent(event);
                        };
                    })()`);
                    await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/?touch=probe`,
                        'typeof switchToNav === "function" && !!document.querySelector(".bookmark-item")');
                    await evalJS('switchToNav()');
                    await waitFor(evalJS, '!isScreenTransitioning()');
                    await evalJS('window.__setHoverFine(true)');
                }
                const dispatch = (type,pointerType) => evalJS(`(async()=>{
                    document.body.classList.remove('tab-blurred');
                    const card=document.querySelector('.nav-bookmark');const r=card.getBoundingClientRect();
                    card.dispatchEvent(new PointerEvent('${type}',{bubbles:true,pointerType:'${pointerType}',clientX:r.x+10,clientY:r.y+10}));
                    await new Promise(requestAnimationFrame);return card.style.transform;
                })()`);
                assert.match(await dispatch('pointermove','mouse'),/perspective/);
                assert.equal(await dispatch('pointerdown','touch'),'');
                assert.equal(await dispatch('pointermove','touch'),'');
                assert.match(await dispatch('pointermove','mouse'),/perspective/);
                if (cdpRestored) {
                    await send('Emulation.setTouchEmulationEnabled',{enabled:true});
                } else {
                    await evalJS('window.__setHoverFine(false)');
                }
                await waitFor(evalJS,'document.querySelector(".nav-bookmark").style.transform === ""');
                if (cdpRestored) {
                    await send('Emulation.setTouchEmulationEnabled',{enabled:false});
                } else {
                    await evalJS('window.__setHoverFine(true)');
                }
                assert.match(await dispatch('pointermove','mouse'),/perspective/);
                console.log('✅ 触屏启动后接鼠标无需刷新；手指不触发倾斜，能力消失时清理，恢复后鼠标可用');
            } finally {
                if (removeMediaProbe) await removeMediaProbe();
            }
        });
    } finally {await chrome.close();await server.close();}
});
