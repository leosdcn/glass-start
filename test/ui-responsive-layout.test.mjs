/** 尺寸变化应直接重排，不能意外给宽度、间距等布局属性添加过渡。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchSession, waitFor } from './support/helpers.mjs';

test('320px 触屏的暗度与动效控件分行，滑块可点按轨道周围', async () => {
  const { chrome, server, send, evalJS } = await launchSession();
  try {
    await send('Emulation.setDeviceMetricsOverride', { width:320, height:568, deviceScaleFactor:1, mobile:true });
    await send('Emulation.setTouchEmulationEnabled', { enabled:true });
    await send('Emulation.setSafeAreaInsetsOverride', { insets: { top:47, bottom:34 } });
    await evalJS('openEditModal()');
    await waitFor(evalJS, 'dom.editModal.open && dom.editModal.getAnimations({subtree:true}).length === 0');
    await evalJS("document.getElementById('tab-btn-appearance').click()");
    const slider = await evalJS(`(() => {
      const { left, top, width, height, bottom } = dom.maskOpacityInput.getBoundingClientRect();
      const motion = dom.settingsTransitionGrid.getBoundingClientRect();
      const panel = dom.editModal.firstElementChild.getBoundingClientRect();
      const contained = [...dom.settingsTransitionGrid.children].every(button => {
        const rect = button.getBoundingClientRect();
        return rect.top >= motion.top && rect.bottom <= motion.bottom;
      });
      return { x:left + width * 0.7, y:top + height / 2 - 19, height, bottom, motionTop:motion.top,
        contained, safe:panel.top >= 47 && panel.bottom <= innerHeight - 34 };
    })()`);
    assert.ok(slider.safe && slider.contained, JSON.stringify(slider));
    assert.ok(slider.motionTop >= slider.bottom);
    assert.ok(slider.height >= 44);
    await send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{ x:slider.x, y:slider.y }] });
    await send('Input.dispatchTouchEvent', { type:'touchEnd', touchPoints:[] });
    await waitFor(evalJS, `Number(dom.maskOpacityInput.value) > 45
      && dom.maskOpacityVal.textContent === dom.maskOpacityInput.value + '%'
      && dom.maskOpacityInput.getAttribute('aria-valuetext') === dom.maskOpacityVal.textContent`);
  } finally {
    await chrome.close();
    await server.close();
  }
});

test('跨分辨率与视口切换无多余布局过渡', async () => {
  const { chrome, server, send, evalJS } = await launchSession();
  const settle = () => evalJS(`Promise.all(document.getAnimations()
    .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))`);
  const inspect = () => evalJS(`new Promise(resolve => requestAnimationFrame(() => {
    const layoutProperty = /^(width|height|minWidth|maxWidth|minHeight|maxHeight|padding|margin|fontSize|lineHeight|gap|rowGap|columnGap|gridTemplate|flexBasis|top$|left$|right$|bottom$)/;
    resolve(document.getAnimations().flatMap(animation => {
      const element = animation.effect.target;
      if (!element?.getClientRects().length) return [];
      const properties = [...new Set(animation.effect.getKeyframes()
        .flatMap(frame => Object.keys(frame).filter(key => layoutProperty.test(key))))];
      return properties.length ? [{ node: element.id || element.className, properties }] : [];
    }));
  }))`);
  const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: false
  });
  const scenes = [
    ['首屏', ''],
    ['导航', 'switchToNav()'],
    ['书签设置', 'switchToStart(); openEditModal()'],
    ['外观', "document.getElementById('tab-btn-appearance').click()"],
    ['壁纸直链', 'dom.urlBgBtn.click()'],
    ['数据管理', "document.getElementById('tab-btn-data').click()"],
    ['书签挑选器', "document.getElementById('tab-btn-bookmarks').click(); openBookmarkPicker()"],
    ['确认框', "showConfirm('布局检查', null, '检查')"],
    ['快捷键', 'dom.confirmCancelBtn.click(); dom.donePickerBtn.click(); closeEditModal(); openShortcutModal()'],
    ['鸣谢', 'closeShortcutModal(); openCreditsModal()']
  ];

  const breakpoints = [
    [3840, 2160], // 4K 超宽屏
    [1920, 1080], // 标准桌面
    [768, 800],   // 平板响应式临界
    [390, 844]    // 移动端视口
  ];

  try {
    for (const [scene, setup] of scenes) {
      if (setup) await evalJS(setup);
      await settle();
      for (const [width, height] of breakpoints) {
        await resize(width, height);
        assert.deepEqual(await inspect(), [], `${scene} ${width}×${height} 不应产生布局属性过渡`);
      }
    }

    // 删除未结束时调整尺寸，仍只允许透明度与 transform 动画
    await evalJS('closeCreditsModal(); openEditModal()');
    await settle();
    const before = await evalJS('dom.editList.querySelectorAll(".edit-row-card").length');
    await evalJS("dom.editList.querySelector('.del-btn').click()");
    await resize(390, 844);
    assert.deepEqual(await inspect(), []);
    await settle();
    assert.equal(await evalJS('dom.editList.querySelectorAll(".edit-row-card").length'), before - 1);
    await evalJS(`(() => {
      cancelEditModal();
      const bookmarks = Array.from({length:48}, (_, i) => ({
        name:'书签 ' + i, url:'https://example.test/' + i, icon:'./icons/github.com.png'
      }));
      saveUserBookmarks(bookmarks);
    })()`);
    await send('Emulation.setTouchEmulationEnabled', {enabled:true});
    assert.equal(await evalJS(`(() => {
      const { top, bottom } = dom.searchInput.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight;
    })()`), true);
    const swipe = async () => {
      for (const [type, y] of [['touchStart',650],['touchMove',565],['touchMove',500],['touchEnd',0]]) {
        await send('Input.dispatchTouchEvent', {type, touchPoints:type === 'touchEnd' ? [] : [{x:185,y}]});
      }
    };
    await evalJS(`dom.startContent.addEventListener('scrollend', () => {
      window.startSwipeFinished = true;
    }, { once: true })`);
    await swipe();
    const settingsTop = await evalJS('dom.editBookmarksBtn.getBoundingClientRect().top');
    await waitFor(evalJS, 'dom.startContent.scrollTop > 0');
    assert.equal(await evalJS('state.currentSection'), 'start');
    await waitFor(evalJS, 'window.startSwipeFinished');
    await evalJS("dom.startContent.scrollTo({ top: dom.startContent.scrollHeight, behavior: 'instant' })");
    assert.equal(await evalJS('dom.bookmarks.lastElementChild.getBoundingClientRect().bottom <= innerHeight'), true);
    assert.equal(await evalJS('dom.editBookmarksBtn.getBoundingClientRect().top'), settingsTop);
    await swipe();
    await waitFor(evalJS, 'state.currentSection === "nav" && !isScreenTransitioning()');
  } finally {
    await chrome.close();
    await server.close();
  }
});
