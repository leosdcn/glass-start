import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchSession, waitFor } from './support/helpers.mjs';

test('响应式布局、动画与降级对比度', async t => {
const { server, chrome, send, evalJS } = await launchSession();
const pressButtonEdge = async (id, scale) => {
  const button = `document.getElementById('${id}')`;
  const edge = await evalJS(`(() => {
    const { left, top, height } = ${button}.getBoundingClientRect();
    return { x: left + 1, y: top + height / 2 };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...edge });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...edge });
  await waitFor(evalJS, `getComputedStyle(${button}).scale === '${scale}'`);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...edge });
};
// 在最亮的白色背板上合成降级底色与控件底色，检查实际文字而非仅检查父容器。
const verifyFallbackText = async () => {
  const ratios = await evalJS(`(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently:true });
    const rgba = color => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    };
    const blend = (fg, bg) => fg.slice(0, 3).map((c, i) => c * fg[3] / 255 + bg[i] * (1 - fg[3] / 255));
    const luminance = rgb => rgb.map(c => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    return ['#searchInput', '#searchInput::placeholder', '.bookmark-title', '#weatherCity',
      '.nav-bookmark', '.bookmark-description', '#editModal h3', '#saveEditBtn', '#editList input'].map(selector => {
      const el = document.querySelector(selector.replace('::placeholder', ''));
      const surface = el.closest('.glass, .glass-strong');
      const layers = [];
      for (let node = el; node; node = node.parentElement) {
        layers.push(rgba(getComputedStyle(node).backgroundColor));
        if (node === surface) break;
      }
      const bg = layers.reverse().reduce((color, layer) => blend(layer, color), [255, 255, 255]);
      const color = getComputedStyle(el, selector.includes('::placeholder') ? '::placeholder' : null).color;
      const fgLum = luminance(blend(rgba(color), bg)), bgLum = luminance(bg);
      return { selector, bg, color, ratio: (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05) };
    });
  })()`);
  for (const result of ratios) assert.ok(result.ratio >= 4.5, `降级文字对比度不足：${JSON.stringify(result)}`);
};
try {
  await t.test('多种视口往返切换，快捷书签即时对齐搜索条', async () => {
  // 先等首屏入场缩放结束，再测相邻帧的响应式布局。
  await waitFor(evalJS, "!dom.bookmarks.parentElement.classList.contains('fade-in')");
  // 在相邻帧快速往返切换尺寸，避免等待过渡结束掩盖容器与内部网格不同步。
  for (const [width, height] of [[2560,1440], [1920,1080], [1280,720], [1000,800], [390,844], [2560,1440], [1920,1080]]) {
    await chrome.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor:1, mobile:false });
    const layout = await evalJS(`new Promise(resolve => requestAnimationFrame(() => {
      const search = document.querySelector('[role="search"]').getBoundingClientRect();
      const grid = dom.bookmarks, nav = grid.parentElement;
      const rect = nav.getBoundingClientRect();
      resolve({ width:rect.width, searchWidth:search.width, left:rect.left, searchLeft:search.left,
        columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length });
    }))`);
    assert.ok(Math.abs(layout.width-layout.searchWidth)<1 && Math.abs(layout.left-layout.searchLeft)<1,
      `${width}px 快捷书签应即时与搜索条对齐：${JSON.stringify(layout)}`);
    assert.equal(layout.columns, width>=768 ? 8 : 4);
  }
  await chrome.send('Emulation.clearDeviceMetricsOverride');
  await waitFor(evalJS, 'innerWidth >= 1400');
  await evalJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  });

  await t.test('设置按钮边缘点击与删除位移动画', async () => {
  await waitFor(evalJS, "!dom.editBookmarksBtn.classList.contains('fade-in')");
  await pressButtonEdge('editBookmarksBtn', '0.94');
  await waitFor(evalJS, 'document.getElementById("editModal").open');
  await waitFor(evalJS, 'dom.editModal.getAnimations({subtree:true}).length === 0');
  assert.equal(await evalJS(`(async () => {
    const [row, sibling] = dom.editList.querySelectorAll('.edit-row-card');
    row.querySelector('.del-btn').click();
    const exit = row.getAnimations().find(animation => !(animation instanceof CSSTransition));
    exit.finish();
    await exit.finished;
    window.shiftedBookmarkRow = sibling;
    return !row.isConnected && sibling.getAnimations().some(animation =>
      animation.effect.getKeyframes().some(frame => frame.transform && frame.transform !== 'none'));
  })()`), true, '删除后的兄弟行应使用同一套位移动画');
  await send('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] });
  await waitFor(evalJS, 'shiftedBookmarkRow.getAnimations().length === 0');
  assert.equal(await evalJS('!shiftedBookmarkRow.style.transform && !shiftedBookmarkRow.style.transition'), true);
  await send('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'no-preference' }] });
  await pressButtonEdge('tab-btn-appearance', '0.96');
  assert.equal(await evalJS("document.querySelector('#tab-btn-appearance').getAttribute('aria-selected')"), 'true',
    '点击设置页签边缘时，按压反馈不应移走点击区域');
  await evalJS("document.querySelector('#tab-btn-bookmarks').click()");
  const rowCount = await evalJS('dom.editList.childElementCount');
  await pressButtonEdge('addBookmarkBtn', '0.96');
  assert.equal(await evalJS('dom.editList.childElementCount'), rowCount + 1);
  await evalJS('cancelEditModal()');
  });

  await t.test('外观排版、直链原位展开、输入法与预设预览同步', async () => {
  // 外观页不能靠压缩网格行高塞进弹窗；窄屏改由内容区滚动，底部操作仍固定。
  await evalJS('openEditModal()');
  await waitFor(evalJS, 'document.getElementById("editModal").open');
  await evalJS('Promise.all(document.getElementById("editModal").getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})))');
  for (const [width, height] of [[1920,1080], [1299,651], [1000,800], [768,800], [640,800], [390,844], [320,740]]) {
    await chrome.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor:2, mobile:false });
    await evalJS("document.getElementById('tab-btn-bookmarks').click()");
    const panelHeight = await evalJS("parseFloat(getComputedStyle(document.getElementById('editModal').querySelector('.glass-strong')).height)");
    await evalJS("document.getElementById('tab-btn-appearance').click(); new Promise(requestAnimationFrame)");
    const layout = await evalJS(`(() => {
      const panel = document.getElementById('tabAppearance'), grid = dom.presetWallpaperGrid;
      const cards = [...grid.querySelectorAll('.preset-bg-card')];
      const rects = cards.map(card=>card.getBoundingClientRect());
      const controls = [...panel.querySelectorAll('.appearance-field')].map(el=>el.getBoundingClientRect());
      const noOverlap = rects.every((r,i)=>rects.slice(i+1).every(other=>
        Math.min(r.right,other.right)-Math.max(r.left,other.left)<1 ||
        Math.min(r.bottom,other.bottom)-Math.max(r.top,other.top)<1));
      const expectedRatio = ${height} <= 700 ? 18/9 : 16/10;
      return {
        sources:cards.map(card=>card.dataset.bg), backgrounds, noOverlap,
        height:parseFloat(getComputedStyle(document.getElementById('editModal').querySelector('.glass-strong')).height),
        horizontalOverflow:panel.scrollWidth>panel.clientWidth+1,
        fullGallery:panel.scrollHeight<=panel.clientHeight+1,
        aligned:Math.max(...controls.map(r=>r.top))-Math.min(...controls.map(r=>r.top))<1,
        framed:cards.every(card=>{
          const image=card.querySelector('.preset-bg-image').getBoundingClientRect();
          const title=card.querySelector('.preset-bg-title').getBoundingClientRect();
          return Math.abs(image.width/image.height-expectedRatio)<0.02 &&
            title.top>image.top && title.bottom<=image.bottom &&
            title.left>=image.left && title.right<=image.right;
        })
      };
    })()`);
    assert.deepEqual(layout.sources, layout.backgrounds);
    assert.equal(layout.height, panelHeight, `${width}px 切换外观页不能撑高弹窗`);
    assert.ok(layout.noOverlap && layout.framed && !layout.horizontalOverflow, `${width}px: ${JSON.stringify(layout)}`);
    if (width>=640) assert.ok(layout.aligned, `${width}px 三组设置保持横排`);
    if (width===1920 || (width===1299 && height===651)) assert.ok(layout.fullGallery, `${width}x${height}px 桌面两排壁纸完整可见`);
    const beforeLink = await evalJS(`({
      controlsHeight:document.getElementById('tabAppearance').querySelector('.appearance-controls').clientHeight,
      galleryTop:document.getElementById('tabAppearance').querySelector('.appearance-gallery').offsetTop
    })`);
    await evalJS('dom.urlBgBtn.click()');
    const linkInput = await evalJS(`({focus:document.activeElement?.id,
      visible:!dom.urlBgInputRow.classList.contains('hidden'),
      inSource:dom.urlBgInputRow.closest('.appearance-source')!==null,
      rowWidth:dom.urlBgInputRow.getBoundingClientRect().width,
      sourceWidth:dom.urlBgBtn.closest('.appearance-source').getBoundingClientRect().width,
      dialogs:[...document.querySelectorAll('dialog[open]')].map(x=>x.id)})`);
    assert.ok(linkInput.focus === 'urlBgInput' && linkInput.visible && linkInput.inSource
      && Math.abs(linkInput.rowWidth-linkInput.sourceWidth)<1,
      `${width}px 网络直链输入在自定义壁纸列原位展开并获得焦点：${JSON.stringify(linkInput)}`);
    assert.deepEqual(await evalJS(`({
      controlsHeight:document.getElementById('tabAppearance').querySelector('.appearance-controls').clientHeight,
      galleryTop:document.getElementById('tabAppearance').querySelector('.appearance-gallery').offsetTop
    })`), beforeLink, `${width}px 展开直链输入不增高设置区或推移壁纸`);
    await evalJS('dom.urlBgCancelBtn.click()');
    assert.equal(await evalJS("dom.urlBgInputRow.classList.contains('hidden') && !dom.urlBgBtnGroup.classList.contains('hidden')"), true);
  }
  await evalJS('dom.urlBgBtn.click()');
  for (const [key, windowsVirtualKeyCode] of [['Escape', 27], ['Enter', 13]]) {
    await send('Input.imeSetComposition', { text:'壁纸', selectionStart:2, selectionEnd:2 });
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key, code:key, windowsVirtualKeyCode });
    }
    assert.equal(await evalJS(`!dom.urlBgInputRow.classList.contains('hidden')
      && OverlayStack.top()?.id === 'editModal' && document.activeElement === dom.urlBgInput`), true,
      `输入法组合期间的 ${key} 应保留直链输入和设置`);
  }
  await send('Input.insertText', { text:'壁纸' });
  for (const type of ['rawKeyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key:'Escape', code:'Escape', windowsVirtualKeyCode:27 });
  }
  assert.equal(await evalJS(`dom.urlBgInputRow.classList.contains('hidden')
    && OverlayStack.top()?.id === 'editModal' && document.activeElement === dom.urlBgBtn`), true,
    'Escape 仅收起直链输入，保留设置并还原焦点');
  await chrome.send('Emulation.setDeviceMetricsOverride', {width:1920,height:1080,deviceScaleFactor:2,mobile:false});
  await evalJS("document.querySelector('#settingsTransitionGrid [data-mode=sheet]').click()");
  assert.equal(await evalJS("document.documentElement.dataset.transitionMode==='sheet' && document.querySelector('#settingsTransitionGrid [data-mode=sheet]').getAttribute('aria-pressed')==='true'"), true);
  const savedBg = await evalJS('state.bg');
  await evalJS('dom.presetWallpaperGrid.querySelectorAll("button")[2].querySelector("svg").dispatchEvent(new MouseEvent("click",{bubbles:true}))');
  await waitFor(evalJS, 'dom.bgLayerNext.style.backgroundImage.includes("bg3.avif") && dom.presetWallpaperGrid.querySelectorAll("button")[2].getAttribute("aria-pressed")==="true"');
  assert.equal(await evalJS('dom.presetWallpaperGrid.querySelectorAll("button[aria-pressed=true]").length'), 1);
  assert.equal(await evalJS('state.bg'), savedBg, '预览不修改已保存预设');
  await evalJS("document.querySelector('#settingsTransitionGrid [data-mode=classic]').click(); cancelEditModal()");
  assert.equal(await evalJS('state.bg'), savedBg, '取消设置保留原壁纸');
  });

  await t.test('减弱动效、减少透明度与滤镜兼容降级对比度', async () => {
  // 同时启用两个系统偏好时，降低透明度仍必须关闭模糊；弹窗不能覆盖实色降级。
  await evalJS('openEditModal()');
  const wasBright = await evalJS("document.documentElement.classList.contains('wallpaper-bright')");
  for (const motion of ['no-preference', 'reduce']) {
    await chrome.send('Emulation.setEmulatedMedia', { features: [
      { name:'prefers-reduced-motion', value:motion },
      { name:'prefers-reduced-transparency', value:'reduce' }
    ] });
    for (const bright of [false, true]) {
      await evalJS(`document.documentElement.classList.toggle('wallpaper-bright', ${bright})`);
      await waitFor(evalJS, `['#weatherBtn', 'nav:has(> #bookmarks)', '#editModal .glass-strong', '.search-box-wrapper', '.nav-surface'].every(selector => {
        const s = getComputedStyle(document.querySelector(selector));
        const alpha = Number(s.backgroundColor.match(/rgba?\\([^)]*, ([\\d.]+)\\)$/)?.[1] || 1);
        return s.backdropFilter === 'none' && s.backgroundImage === 'none' && alpha >= 0.9;
      })`);
      await verifyFallbackText();
    }
  }
  await chrome.send('Emulation.setEmulatedMedia', { features: [] });
  // Chromium 支持滤镜；仅在测试页中强制启用现有 @supports 降级分支。
  assert.equal(await evalJS(`(() => {
    const activateFallback = container => {
      for (let i = 0; i < container.cssRules.length; i++) {
        const rule = container.cssRules[i];
        if (rule instanceof CSSSupportsRule && rule.conditionText.startsWith('not ') && rule.conditionText.includes('backdrop-filter')) {
          const replacement = '@supports (display: block) {' + Array.from(rule.cssRules, r => r.cssText).join('') + '}';
          container.deleteRule(i);
          container.insertRule(replacement, i);
          return true;
        }
        if (rule.cssRules && activateFallback(rule)) return true;
      }
      return false;
    };
    return Array.from(document.styleSheets).some(activateFallback);
  })()`), true, '找到并启用滤镜兼容降级规则');
  for (const bright of [false, true]) {
    await evalJS(`document.documentElement.classList.toggle('wallpaper-bright', ${bright})`);
    await verifyFallbackText();
  }
  await evalJS(`document.documentElement.classList.toggle('wallpaper-bright', ${wasBright}); closeEditModal()`);
  });
} finally {
  await chrome.close();
  await server.close();
}
});
