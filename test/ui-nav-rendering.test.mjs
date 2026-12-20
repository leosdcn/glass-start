import assert from 'node:assert/strict';
import { addNewDocumentScript, launchSession, navigateAndWait, waitFor } from './support/helpers.mjs';
import { test } from 'node:test';

test("图标空闲准备与延迟加载", async () => {
    const { server, chrome, send, evalJS } = await launchSession();
    try {
        await send('Network.enable');
        const externalImages = [];
        const origin = `http://127.0.0.1:${server.port}`;
        send('Network.requestWillBeSent', ({ type, request }) => {
            const url = new URL(request.url);
            if (type === 'Image' && /^https?:$/.test(url.protocol) && url.origin !== origin) {
                externalImages.push(url.href);
            }
        });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setCacheDisabled', { cacheDisabled: true });
        const removeWeatherSeed = await addNewDocumentScript(send, `
            localStorage.setItem('glass_weather_cache', JSON.stringify({timestamp:Date.now(),current:{temp:20},daily:[]}));
        `);
        for (const [width, limit] of [[767, 2], [768, 5]]) {
            await send('Emulation.setDeviceMetricsOverride', { width, height: 915, deviceScaleFactor: 1, mobile: false });
            await navigateAndWait(send, evalJS, `${origin}/?viewport=${width}`, 'typeof switchToNav === "function"');
            await waitFor(evalJS, `dom.navCategories.querySelector('img.lazy-icon[fetchpriority="low"]')`);
            assert.equal(await evalJS(`(() => {
        const firstScreen = new Set([...dom.bookmarks.querySelectorAll('img')].map(img=>img.src));
        const resources = new Set(performance.getEntriesByType('resource').map(entry=>entry.name));
        const categories = [...dom.navCategories.querySelectorAll('.category-block')];
        const iconsIn = blocks => blocks.flatMap(block => [...block.querySelectorAll('img.lazy-icon')]);
        const prepared = iconsIn(categories.slice(0, ${limit}));
        const deferred = iconsIn(categories.slice(${limit}));
        return prepared.length > 0 && prepared.every(img=>img.getAttribute('src')?.startsWith('./image-builds/') &&
            img.loading === 'eager' && img.fetchPriority === 'low') &&
            deferred.length > 0 && deferred.every(img => {
                if (img.hasAttribute('src') || !img.dataset.navSrc) return false;
                const url = new URL(img.dataset.navSrc, location.href).href;
                return firstScreen.has(url) || !resources.has(url);
            });
    })()`), true, `${width}px 首页只应空闲准备前 ${limit} 个分类`);
            if (width === 767) {
                assert.deepEqual(await evalJS(`(() => {
                    switchToNav();
                    const pending = index => dom.navCategories.querySelector('.category-block:nth-child(' + index + ') img[data-nav-src]');
                    return [isScreenTransitioning(), [1, 2].every(index => !pending(index)), [3, 4, 5, 6].every(index => !!pending(index))];
                })()`), [true, true, true]);
                await waitFor(evalJS, '!isScreenTransitioning()');
                await evalJS('switchToStart()');
                await waitFor(evalJS, '!isScreenTransitioning()');
            }
        }
        await send('Emulation.clearDeviceMetricsOverride');
        await waitFor(evalJS, `(() => {
        const resources = new Set(performance.getEntriesByType('resource').map(entry=>entry.name));
        const icons = pageData.categories.map(cat=>cat.icon).filter(icon=>icon?.startsWith('./'));
        return icons.length > 0 && icons.every(icon=>resources.has(new URL(icon,location.href).href));
    })()`);
        assert.equal(await evalJS('state.currentSection'), 'start');

        await evalJS('switchToNav()');
        await waitFor(evalJS, '!isScreenTransitioning() && dom.navCategories.querySelector("img").naturalWidth > 0');
        await waitFor(evalJS, 'dom.navSection.querySelectorAll("img[data-nav-src]").length === 0', 2500);
        await evalJS(`(() => {
        window.lastNavIcon = dom.navCategories.querySelector('.category-block:last-child img.lazy-icon');
        lastNavIcon.scrollIntoView({block:'center',behavior:'instant'});
    })()`);
        await waitFor(evalJS, 'lastNavIcon.naturalWidth > 0 && lastNavIcon.classList.contains("loaded")');
        const iconErrors = await evalJS(`(async () => {
            const groups = [
                [dom.bookmarks, pageData.bookmarks],
                [dom.navCategories, pageData.categories.flatMap(category => category.bookmarks)]
            ];
            const errors = [];
            for (const [container, bookmarks] of groups) {
                const icons = [...container.querySelectorAll('img.lazy-icon')];
                if (!icons.length || icons.length !== bookmarks.length) {
                    errors.push(container.id + ': 图标数量 ' + icons.length + '/' + bookmarks.length);
                    continue;
                }
                const expected = bookmarks.map(bookmark => new URL(window.__imageAssetUrl(bookmark.icon), location.href).href).sort();
                const actual = icons.map(icon => icon.src).sort();
                if (expected.some((url, index) => url !== actual[index])) {
                    errors.push(container.id + ': 渲染的图标与书签目录不一致');
                }
                for (const icon of icons) {
                    const url = new URL(icon.src, location.href);
                    if (url.origin !== location.origin || !/^[/]image-builds[/][a-f0-9]{24}[/]icons[/]/.test(url.pathname)) {
                        errors.push(icon.src + ': 图标来源错误');
                        continue;
                    }
                    // 延迟加载已用末尾卡片验证，这里让离屏图片也能直接解码。
                    icon.loading = 'eager';
                    try { await icon.decode(); }
                    catch { errors.push(icon.src + ': 图标解码失败'); }
                }
            }
            return errors;
        })()`);
        assert.deepEqual(iconErrors, []);
        assert.deepEqual(externalImages, []);
        await send('Page.reload');
        await waitFor(evalJS, 'typeof switchToNav === "function" && state.currentSection === "nav" && dom.navCategories.querySelector("img")?.naturalWidth > 0');
        await waitFor(evalJS, 'dom.navSection.querySelectorAll("img[data-nav-src]").length === 0', 2500);

        await removeWeatherSeed();
    } finally {
        await chrome.close();
        await server.close();
    }
});

test("最后一个分类对齐与滚动边界", async () => {
    const { server, chrome, send, evalJS } = await launchSession();
    try {
        await evalJS('switchToNav()');
        await waitFor(evalJS, '!isScreenTransitioning()');
        for (const [width, height] of [[1280, 800], [1920, 1080], [390, 844]]) {
            await send('Emulation.setDeviceMetricsOverride', {
                width, height, deviceScaleFactor: 1, mobile: width === 390
            });
            await send('Emulation.setTouchEmulationEnabled', { enabled: width === 390 });
            const { target, bottom } = await evalJS(`(() => {
                const { navContent, navCategories, sidebarList } = dom;
                navContent.scrollTo({ top: 0, behavior: 'instant' });
                sidebarList.lastElementChild.click();
                return {
                    target: navCategories.lastElementChild.offsetTop - navCategories.firstElementChild.offsetTop,
                    bottom: navContent.scrollHeight - navContent.clientHeight
                };
            })()`);
            assert.ok(Math.abs(bottom - target) <= 1, `${width}×${height} 的短分类应在顶对齐时滚到底`);
            await waitFor(evalJS, `Math.abs(dom.navContent.scrollTop - ${target}) <= 1 &&
                dom.sidebarList.lastElementChild.getAttribute('aria-current') === 'location'`);
        }

        const lastCardClearance = await evalJS(`(() => {
            const { navContent, navCategories } = dom;
            const grid = navCategories.lastElementChild.querySelector('.nav-bookmark-grid');
            for (let i = 0; i < 30; i++) grid.append(grid.firstElementChild.cloneNode(true));
            navContent.scrollTo({ top: navContent.scrollHeight, behavior: 'instant' });
            return navContent.getBoundingClientRect().bottom - grid.lastElementChild.getBoundingClientRect().bottom;
        })()`);
        assert.ok(lastCardClearance >= 72, '长分类滚到底时最后一排应完整避开渐隐区');
    } finally {
        await chrome.close();
        await server.close();
    }
});

test('分类高亮始终跟随位置，平滑跳转中断后照常更新', async () => {
    const { server, chrome, evalJS } = await launchSession();
    try {
        await evalJS('switchToNav()');
        await waitFor(evalJS, '!isScreenTransitioning()');
        const result = await evalJS(`(async () => {
            const { navContent, sidebarList } = dom;
            const current = () => sidebarList.querySelector('.active').dataset.target;
            const end = () => new Promise(resolve => navContent.addEventListener('scrollend', resolve, { once: true }));
            const firstEnd = end();
            sidebarList.children[2].click();
            await firstEnd;

            sidebarList.children[5].click();
            // 旧滚动结束时，新的平滑滚动还没移动。
            navContent.dispatchEvent(new Event('scrollend'));
            updateSidebarActive();
            const during = current();
            await end();
            updateSidebarActive();
            const arrived = current();

            sidebarList.children[4].click();
            const finalEnd = end();
            navContent.scrollTo({ top: 0, behavior: 'instant' });
            await finalEnd;
            updateSidebarActive();
            return { during, arrived, after: current() };
        })()`);
        assert.deepEqual(result, { during: 'cat-2', arrived: 'cat-5', after: 'cat-0' });
    } finally {
        await chrome.close();
        await server.close();
    }
});

test("原生滚动与事件阻塞区域", async () => {
    /** 验证导航页原生滚轮滚动不进入常驻的主线程阻塞区域。 */


    const { server, chrome, send, evalJS } = await launchSession();
    let layers = [];
    const wheelRegions = () => layers.flatMap(layer => layer.scrollRects || []).filter(rect => rect.type === 'WheelEventHandler');
    try {
        send('LayerTree.layerTreeDidChange', event => { layers = event.layers || []; });
        await send('LayerTree.enable');
        await evalJS('switchToNav()');
        await waitFor(evalJS, 'state.currentSection === "nav" && !isScreenTransitioning()');
        await evalJS("dom.navContent.style.scrollBehavior='auto'; dom.navContent.scrollTop=500");
        const point = await evalJS(`(() => {
        const rect = dom.navContent.getBoundingClientRect();
        return { x:rect.x + rect.width / 2, y:rect.y + rect.height / 2 };
    })()`);
        // 验证浏览器合成层的滚轮阻塞区域，而非只检查监听器参数。
        await waitFor(async () => layers.length > 0 && wheelRegions().length === 0, 'true');
        assert.equal(wheelRegions().length, 0);

        for (let i = 0; i < 24; i++) {
            const before = await evalJS('dom.navContent.scrollTop');
            const deltaY = i % 2 === 0 ? 120 : -120;
            await send('Input.dispatchMouseEvent', { type:'mouseWheel', ...point, deltaX:0, deltaY });
            await waitFor(evalJS, `Math.abs(dom.navContent.scrollTop - ${before}) > 20`);
            assert.equal(await evalJS('state.currentSection'), 'nav');
        }
        assert.equal(wheelRegions().length, 0);
        assert.deepEqual(await evalJS(`[
        document.querySelectorAll('#sidebarList [aria-current="location"]').length,
        document.querySelector('#sidebarList .active')?.getAttribute('aria-current')
    ]`), [1,'location']);

        await evalJS(`(() => {
        const box = dom.navContent.getBoundingClientRect();
        window.__hoveredNavCard = [...document.querySelectorAll('.nav-bookmark')].find(card => {
            const rect = card.getBoundingClientRect();
            return rect.top > box.top && rect.bottom < box.bottom;
        });
        const rect = __hoveredNavCard.getBoundingClientRect();
        __hoveredNavCard.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',clientX:rect.x+10,clientY:rect.y+10}));
    })()`);
        await waitFor(evalJS, '__hoveredNavCard.style.transform.includes("perspective")');

        // 动画时仍阻止原生滚动，完成或唤醒后必须释放。
        assert.deepEqual(await evalJS(`(() => {
        const before = dom.navContent.scrollTop;
        switchToStart();
        const e = new WheelEvent('wheel',{deltaY:100,cancelable:true,bubbles:true});
        document.dispatchEvent(e);
        return [e.defaultPrevented, before > 0, dom.navContent.scrollTop === before, __hoveredNavCard.style.transform];
    })()`), [true,true,true,'']);
        await waitFor(evalJS, '!isScreenTransitioning()');
        assert.equal(await evalJS('dom.navContent.scrollTop'), 0);
        assert.equal(await evalJS(`(() => {
        const e = new WheelEvent('wheel',{deltaY:-100,cancelable:true,bubbles:true});
        document.dispatchEvent(e);
        return e.defaultPrevented;
    })()`), false);
        await evalJS(`(() => {
        switchToNav();
        const card = document.querySelector('.nav-bookmark');
        const rect = card.getBoundingClientRect();
        card.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',clientX:rect.x+10,clientY:rect.y+10}));
    })()`);
        await evalJS('(async () => { await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame); })()');
        assert.equal(await evalJS('document.querySelector(".nav-bookmark").style.transform'), '');
        assert.equal(await evalJS(`(() => {
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        const e = new WheelEvent('wheel',{deltaY:10,cancelable:true,bubbles:true});
        document.dispatchEvent(e);
        return e.defaultPrevented;
    })()`), false);
    } finally {
        await chrome.close();
        await server.close();
    }
});

test('窄屏分类栏首尾留白、触控高度与滚动联动', async () => {
  const { server, chrome, send, evalJS } = await launchSession();
  try {
    await send('Emulation.setDeviceMetricsOverride', {
      width: 402,
      height: 874,
      deviceScaleFactor: 3,
      mobile: true
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await waitFor(evalJS, 'window.innerWidth === 402');

    await evalJS('window.switchToNav()');
    await waitFor(evalJS, 'state.currentSection === "nav" && !isScreenTransitioning()');

    assert.equal(await evalJS("dom.sidebarList.firstElementChild.classList.contains('active') && dom.sidebar.scrollLeft === 0"), true);
    const leftInset = await evalJS('dom.sidebarList.firstElementChild.getBoundingClientRect().left - dom.sidebar.getBoundingClientRect().left');
    const mask = await evalJS('getComputedStyle(dom.sidebar).maskImage');
    assert.notEqual(mask, 'none');
    assert.equal(leftInset, 8);
    assert.equal(await evalJS('dom.sidebarList.firstElementChild.getBoundingClientRect().height >= 35'), true);
    await evalJS('dom.sidebarList.lastElementChild.click()');
    await waitFor(evalJS, `Math.abs(dom.sidebar.scrollLeft - (dom.sidebar.scrollWidth - dom.sidebar.clientWidth)) < 1 &&
      dom.sidebarList.lastElementChild.getAttribute('aria-current') === 'location'`);
    const rightInset = await evalJS('dom.sidebar.getBoundingClientRect().right - dom.sidebarList.lastElementChild.getBoundingClientRect().right');
    assert.ok(Math.abs(rightInset - leftInset) < 1, '首尾分类在滚动端点应有相同留白');
    assert.equal(await evalJS('getComputedStyle(dom.sidebar).maskImage'), mask);

    await evalJS("dom.navContent.scrollTo({ top: 0, behavior: 'instant' })");
    await waitFor(evalJS, "dom.sidebarList.firstElementChild.classList.contains('active') && dom.sidebar.scrollLeft === 0");
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('导航悬停与拖拽渲染', async () => {
    const {server,chrome,send,evalJS} = await launchSession();
    const settleCard = () => waitFor(evalJS, `renderCard.getAnimations({subtree:true}).every(a=>a.playState!=='running')`);
    try {
        await evalJS('switchToNav()');
        await waitFor(evalJS, '!isScreenTransitioning()');
        const point = await evalJS(`(() => {
            window.renderCard=document.querySelector('.nav-bookmark');
            const r=renderCard.getBoundingClientRect();
            window.renderPoint={x:r.x+30,y:r.y+r.height/2};
            return renderPoint;
        })()`);
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
        await settleCard();

        const spotlight = await evalJS(`(() => {
            const style = getComputedStyle(renderCard, '::before');
            const matrix = new DOMMatrix(style.transform);
            return {
                x: matrix.m41,
                y: matrix.m42,
                expectedX: parseFloat(renderCard.style.getPropertyValue('--mouse-x')),
                expectedY: parseFloat(renderCard.style.getPropertyValue('--mouse-y')),
                clipped: getComputedStyle(renderCard).overflow
            };
        })()`);
        assert.ok(Math.abs(spotlight.x - spotlight.expectedX) < 0.01);
        assert.ok(Math.abs(spotlight.y - spotlight.expectedY) < 0.01);
        assert.equal(spotlight.clipped, 'hidden');

        // 从已悬停卡片返回时，结束旧的悬停过渡，移动中的卡片也不能命中指针。
        await evalJS('switchToStart()');
        assert.deepEqual(await evalJS(`(() => {
            const card = getComputedStyle(renderCard);
            return [document.body.classList.contains('is-screen-transitioning'),card.pointerEvents,
                card.transitionDuration,getComputedStyle(renderCard,'::before').transitionDuration,
                getComputedStyle(renderCard.querySelector('.icon-box')).transitionDuration];
        })()`), [true,'none','0s','0s','0s']);
        await waitFor(evalJS, '!isScreenTransitioning()');
        await evalJS('switchToNav()');
        assert.equal(await evalJS('getComputedStyle(renderCard).pointerEvents'), 'none');
        await waitFor(evalJS, '!isScreenTransitioning()');
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
        await settleCard();
        assert.equal(await evalJS(`renderCard.matches(':hover') && getComputedStyle(renderCard).pointerEvents === 'auto' &&
            Number(getComputedStyle(renderCard,'::before').opacity) > 0.99 &&
            getComputedStyle(renderCard).transitionDuration.split(',').some(value=>parseFloat(value)>0)`), true);

        await evalJS('switchToStart()');
        await waitFor(evalJS, '!isScreenTransitioning()');
        await evalJS('openEditModal()');
        await waitFor(evalJS, 'document.getElementById("editModal").open');
        await evalJS(`(() => {
            const rows = dom.editList.querySelectorAll('.edit-row-card');
            const source = rows[0];
            source.querySelector('.drag-handle').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
            source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true}));
            window.renderDragTarget=rows[2];
            window.renderDragRect=renderDragTarget.getBoundingClientRect();
            renderDragTarget.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,clientY:renderDragRect.top+5}));
        })()`);
        await waitFor(evalJS, 'renderDragTarget.classList.contains("drop-target-above")');
        await evalJS(`renderDragTarget.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,clientY:renderDragRect.bottom-2}))`);
        await waitFor(evalJS, 'renderDragTarget.classList.contains("drop-target-below")');
        assert.equal(await evalJS(`dom.editList.querySelectorAll('.drop-target-above,.drop-target-below').length`),1);
        await evalJS(`dom.editList.dispatchEvent(new DragEvent('dragleave',{bubbles:true}))`);
        assert.equal(await evalJS(`dom.editList.querySelectorAll('.drop-target-above,.drop-target-below').length`),0);
        assert.deepEqual(await evalJS(`(async () => {
            const rows = [...dom.editList.querySelectorAll('.edit-row-card')];
            const [source, alternate, target] = rows;
            const order = () => modalState.draftBookmarks.map(bookmark => bookmark.id);
            const drag = (element, type, clientY) =>
                element.dispatchEvent(new DragEvent(type, {bubbles:true,cancelable:true,clientY}));
            const start = () => {
                source.querySelector('.drag-handle').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
                drag(source,'dragstart',0);
            };
            const unchanged = [];
            const original = JSON.stringify(order());
            for (const [invalid, event] of [[source, 'dragenter'], [dom.editList, 'dragover']]) {
                start();
                drag(target, 'dragover', target.getBoundingClientRect().bottom-2);
                await new Promise(requestAnimationFrame);
                drag(invalid, event, invalid.getBoundingClientRect().top+5);
                const noIndicator = !dom.editList.querySelector('.drop-target-above,.drop-target-below');
                drag(invalid, 'drop', invalid.getBoundingClientRect().top+5);
                drag(source, 'dragend', 0);
                unchanged.push(noIndicator && JSON.stringify(order()) === original);
            }
            start();
            drag(target, 'dragover', target.getBoundingClientRect().bottom-2);
            drag(alternate, 'drop', alternate.getBoundingClientRect().bottom-2);
            drag(source, 'dragend', 0);
            return {unchanged, actualTarget: order()[0] === alternate.dataset.id && order()[1] === source.dataset.id
                && order()[2] === target.dataset.id};
        })()`), { unchanged: [true,true], actualTarget: true });
    } finally {
        await chrome.close();
        await server.close();
    }
});
