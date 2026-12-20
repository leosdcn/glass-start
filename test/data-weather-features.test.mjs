/** 验证天气胶囊交互、弹窗布局规范及休眠唤醒感知。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchSession, pressKey, waitFor, navigateAndWait, addNewDocumentScript } from './support/helpers.mjs';

test('天气交互、弹窗规范与休眠感知套件', async (t) => {
  const { server, chrome, send, evalJS } = await launchSession();
  const press = (key) => pressKey(evalJS, key);
  let removeFetchStub;

  try {
    // 在应用中固定请求边界，避免真实定位网络阻塞测试
    removeFetchStub = await addNewDocumentScript(send, `
      window.fetch = async () => ({ ok: true, json: async () => ({}) });
    `);
    await navigateAndWait(send, evalJS, `http://127.0.0.1:${server.port}/`,
      'typeof openEditModal === "function" && !!document.querySelector(".bookmark-item") && !isFetchingWeather');
    await removeFetchStub();
    removeFetchStub = undefined;
    await t.test('天气胶囊整体缩放、边缘点击、Escape 退栈与 ARIA 状态同步', async () => {
      const widgetExists = await evalJS(`!!document.getElementById('weatherWidget') && !!document.getElementById('weatherBtn')`);
      assert.equal(widgetExists, true);

      await waitFor(evalJS, "!dom.weatherBtn.classList.contains('fade-in')");
      const edge = await evalJS(`(() => {
        const { left, top, height } = dom.weatherBtn.getBoundingClientRect();
        return { x: left + 1, y: top + height / 2 };
      })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...edge });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...edge });
      await waitFor(evalJS, "getComputedStyle(dom.weatherBtn).scale === '0.94'");
      assert.equal(await evalJS('getComputedStyle(dom.weatherTemp).scale'), 'none');
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...edge });
      await waitFor(evalJS, `document.getElementById('weatherPopover')?.classList.contains('active') && OverlayStack.top()?.id === 'weatherPopover'`);
      const popoverOpened = await evalJS(`({
        active: document.getElementById('weatherPopover').classList.contains('active'),
        ariaHidden: document.getElementById('weatherPopover').getAttribute('aria-hidden') === 'false',
        expanded: document.getElementById('weatherBtn').getAttribute('aria-expanded') === 'true',
        stackTop: OverlayStack.top() ? OverlayStack.top().id : null
      })`);
      assert.ok(popoverOpened.active && popoverOpened.ariaHidden && popoverOpened.expanded && popoverOpened.stackTop === 'weatherPopover');

      await evalJS("dom.weatherPopover.querySelector('button').focus()");
      assert.equal(await evalJS('dom.weatherPopover.contains(document.activeElement)'), true);
      await press('Escape');
      await waitFor(evalJS, `!document.getElementById('weatherPopover')?.classList.contains('active') && OverlayStack.isEmpty()`);
      const popoverClosed = await evalJS(`({
        active: document.getElementById('weatherPopover').classList.contains('active'),
        expanded: document.getElementById('weatherBtn').getAttribute('aria-expanded') === 'false',
        stackTop: OverlayStack.top() ? OverlayStack.top().id : null
      })`);
      assert.ok(!popoverClosed.active && popoverClosed.expanded && popoverClosed.stackTop === null);
      assert.equal(await evalJS('document.activeElement === dom.weatherBtn'), true);
    });

    await t.test('天气详情显示地点和温度', async () => {
      await evalJS(`(() => {
        const mockData = {
          location: { name: '上海市', fullName: '中国 · 上海市' },
          current: {
            temp: 31, apparent: 36, weatherText: '多云', icon: '⛅', humidity: 60, windSpeed: 3.7, pop: 16,
            sunriseToday: '05:35', sunsetToday: '18:59', sunriseTomorrow: '05:36'
          },
          daily: [
            { label: '今天', icon: '🌦️', text: '毛毛雨', tempMin: 24, tempMax: 32 },
            { label: '明天', icon: '🌦️', text: '阵雨', tempMin: 25, tempMax: 29 },
            { label: '周四', icon: '🌧️', text: '中度阵雨', tempMin: 24, tempMax: 31 },
            { label: '周五', icon: '⛈️', text: '雷雨伴冰雹', tempMin: 25, tempMax: 29 }
          ]
        };
        renderWeatherPopover(mockData);
        openWeatherPopover();
      })()`);
      await waitFor(evalJS, `document.getElementById('weatherPopover')?.classList.contains('active') && (document.getElementById('weatherPopover')?.innerText || '').includes('31°C')`);
      assert.match(await evalJS('dom.weatherPopover.innerText'), /中国 · 上海市/);
    });

    await t.test('刷新按钮边缘与箭头中心共享悬停和指针命中区域', async () => {
      const opacity = `getComputedStyle(document.querySelector('#weatherRefreshBtn svg')).opacity`;
      await waitFor(evalJS, 'dom.weatherPopover.getAnimations().length === 0');
      const points = await evalJS(`(() => {
        const { left, top, width, height } = document.querySelector('#weatherRefreshBtn').getBoundingClientRect();
        const y = top + height / 2;
        return [{ x: left + 4, y }, { x: left + width / 2, y }];
      })()`);

      assert.equal(await evalJS(opacity), '0.7');
      for (const { x, y } of points) {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await waitFor(evalJS, `${opacity} === '1'`);
        assert.equal(await evalJS(`document.elementFromPoint(${x}, ${y})?.id`), 'weatherRefreshBtn');
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await waitFor(evalJS, `${opacity} === '0.7'`);
    });

    // 先验证鼠标悬停，避免触摸模拟改变后续的悬停能力。
    await t.test('手机横屏可滑到末条预报并用键盘聚焦数据来源', async () => {
      await send('Emulation.setDeviceMetricsOverride', { width: 667, height: 320, deviceScaleFactor: 1, mobile: true });
      await send('Emulation.setTouchEmulationEnabled', { enabled: true });
      try {
        await waitFor(evalJS, 'dom.weatherPopover.getAnimations().length === 0');
        const panel = await evalJS(`(() => {
          const rect = dom.weatherPopover.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, x: rect.x + rect.width / 2, y: rect.bottom - 24,
            onTop: dom.weatherPopover.contains(document.elementFromPoint(rect.right - 24, rect.bottom - 24)),
            scrollable: dom.weatherPopover.scrollHeight > dom.weatherPopover.clientHeight };
        })()`);
        assert.ok(panel.scrollable && panel.onTop && panel.bottom <= 320, JSON.stringify(panel));
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: panel.x, y: panel.y }] });
        for (const fraction of [0.25, 0.5, 0.75, 1]) {
          await send('Input.dispatchTouchEvent', { type: 'touchMove',
            touchPoints: [{ x: panel.x, y: panel.y - (panel.y - panel.top - 8) * fraction }] });
        }
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await waitFor(evalJS, `(() => {
          const last = dom.weatherPopover.querySelector('[data-weather-forecast]').lastElementChild;
          return dom.weatherPopover.scrollTop > 0 && last.getBoundingClientRect().bottom <=
             dom.weatherPopover.getBoundingClientRect().bottom;
        })()`);
        await evalJS("document.querySelector('#tempUnitToggleBtn').focus()");
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        assert.equal(await evalJS("document.activeElement.href"), 'https://open-meteo.com/');
      } finally {
        await send('Emulation.clearDeviceMetricsOverride');
        await send('Emulation.setTouchEmulationEnabled', { enabled: false });
        await evalJS('dom.weatherPopover.scrollTop = 0');
      }
    });

    await t.test('键盘连续切换温度单位后保留控件焦点', async () => {
      await evalJS(`document.getElementById('tempUnitToggleBtn').focus()`);
      for (const [key, code, unit] of [['Enter', 'Enter', 'F'], [' ', 'Space', 'C']]) {
        const windowsVirtualKeyCode = key === 'Enter' ? 13 : 32;
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, text: key === 'Enter' ? '\r' : ' ' });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
        const result = await evalJS(`({
          focused: document.activeElement?.id,
          unit: storageGet(CONFIG.KEYS.TEMP_UNIT)
        })`);
        assert.deepEqual(result, { focused: 'tempUnitToggleBtn', unit });
        const temp = unit === 'F' ? '88' : '31';
        assert.equal(await evalJS('dom.weatherTemp.textContent'), temp + '°');
        assert.ok((await evalJS('dom.weatherPopover.innerText')).includes(temp + '°' + unit));
      }
    });

    await t.test('预报更新保留温标控件和键盘焦点', async () => {
      assert.equal(await evalJS(`(() => {
        const button = document.querySelector('#tempUnitToggleBtn');
        button.focus();
        renderWeatherPopover({current:{temp:25}, daily:[]});
        return button === document.querySelector('#tempUnitToggleBtn') && document.activeElement === button;
      })()`), true);
    });

    await t.test('太阳提示使用天气地点时区，兼容夏令时及无时区旧缓存', async () => {
      await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Shanghai' });
      const cases = [
        ['Europe/London', '2026-11-04T12:00:00Z', '今日日落', '16:30'],
        ['Europe/London', '2026-11-04T20:00:00Z', '明日日出', '07:02'],
        ['America/New_York', '2026-07-04T10:00:00Z', '今日日出', '07:00'],
        ['America/New_York', '2026-11-04T12:00:00Z', '今日日落', '16:30'],
        [undefined, '2026-11-04T12:00:00Z', '明日日出', '07:02']
      ];
      try {
        for (const [timezone, instant, label, time] of cases) {
          const text = await evalJS(`(() => {
            const OriginalDate = Date;
            window.Date = class extends OriginalDate { constructor(...args) {
              if (args.length) super(...args); else super(${JSON.stringify(instant)});
            }};
            try {
              renderWeatherPopover({ timezone: ${JSON.stringify(timezone) || 'undefined'},
                location: { name: '时区测试' }, current: { temp: 10,
                  sunriseToday: '07:00', sunsetToday: '16:30', sunriseTomorrow: '07:02' }, daily: [] });
              return dom.weatherPopover.textContent;
            } finally { window.Date = OriginalDate; }
          })()`);
          assert.ok(text.includes(label) && text.includes(time), `${timezone}: ${text}`);
        }
      } finally {
        await send('Emulation.setTimezoneOverride', { timezoneId: '' });
      }
    });

    await t.test('关闭期间跨过日落，再开天气详情即刷新太阳提示', async () => {
      assert.deepEqual(await evalJS(`(() => {
        const RealDate = Date;
        let instant = '2026-11-04T12:00:00Z';
        window.Date = class extends RealDate {
          constructor(...args) { if (args.length) super(...args); else super(instant); }
        };
        const { weatherBtn, weatherPopover } = dom;
        const wasOpen = OverlayStack.has('weatherPopover');
        try {
          if (wasOpen) weatherBtn.click();
          renderWeatherPopover({ timezone: 'Europe/London', current: { temp: 10 },
            daily: [
              { date: '2026-11-04', sunset: '2026-11-04T16:30' },
              { date: '2026-11-05', sunrise: '2026-11-05T07:02' }
            ] });
          const before = weatherPopover.textContent.includes('今日日落');
          instant = '2026-11-04T20:00:00Z';
          weatherBtn.click();
          return [before, weatherPopover.textContent.includes('明日日出')];
        } finally {
          if (!wasOpen && OverlayStack.has('weatherPopover')) weatherBtn.click();
          window.Date = RealDate;
        }
      })()`), [true, true]);
    });

    await t.test('标签页休眠唤醒感知与天气/时钟即时对齐', async () => {
      await evalJS(`(() => {
        window.savedWakeFetch = window.fetch;
        window.fetch = async () => new Response(JSON.stringify({current:{temperature_2m:26}}));
      })()`);
      try {
        for (const event of ['visibilitychange', 'pageshow']) {
          await evalJS(`(() => {
            const location = { name: '北京', lat: 39.9, lon: 116.4, timestamp: Date.now() };
            storageSet(CONFIG.KEYS.WEATHER_LOC, location);
            storageSet(CONFIG.KEYS.WEATHER_CACHE, { timestamp: 1, location, current: {temp: 20}, daily: [] });
            dom.clock.textContent = '';
            if ('${event}' === 'pageshow') window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
            else document.dispatchEvent(new Event('visibilitychange'));
          })()`);
          await waitFor(evalJS, 'storageGet(CONFIG.KEYS.WEATHER_CACHE)?.current.temp === 26 && !isFetchingWeather');
          assert.ok(await evalJS('dom.clock.textContent'));
        }
      } finally {
        await evalJS('window.fetch = savedWakeFetch; delete window.savedWakeFetch');
      }
    });

    await t.test('手动刷新重绘预报后保留最短忙碌反馈', async () => {
      const state = await evalJS(`(async () => {
        const originalFetch = window.fetch;
        window.fetch = async url => {
          if (url.includes('ipwho.is')) return {ok:true,json:async()=>({success:true,latitude:31,longitude:121,city:'上海'})};
          if (url.includes('/forecast?')) return {ok:true,json:async()=>({current:{temperature_2m:37,weather_code:0},daily:{}})};
          throw new Error('Unexpected weather URL: ' + url);
        };
        try {
          const button = dom.weatherPopover.querySelector('#weatherRefreshBtn');
          button.click();
          await updateWeather(true);
          const current = dom.weatherPopover.querySelector('#weatherRefreshBtn');
          return {
            updated: storageGet(CONFIG.KEYS.WEATHER_CACHE).current.temp === 37,
            busy: current.getAttribute('aria-disabled') === 'true' && current.getAttribute('aria-busy') === 'true',
            spinning: current.querySelector('svg').classList.contains('weather-spin')
          };
        } finally { window.fetch = originalFetch; }
      })()`);
      assert.deepEqual(state, {updated:true,busy:true,spinning:true});
      await waitFor(evalJS, `(() => {
        const button = dom.weatherPopover.querySelector('#weatherRefreshBtn');
        return !button.hasAttribute('aria-disabled') && !button.hasAttribute('aria-busy') && !button.querySelector('.weather-spin');
      })()`);
    });

    await t.test('重载时跳过历史坏缓存并自动刷新', async () => {
      const removeForecastStub = await addNewDocumentScript(send, `
        const fallbackFetch = window.fetch;
        window.fetch = url => {
          if (!String(url).includes('/forecast?')) return fallbackFetch(url);
          window.tempBeforeForecast = document.getElementById('weatherTemp').textContent;
          return Promise.resolve(new Response(JSON.stringify({
            current: { temperature_2m: 24 }, daily: { time: ['2026-11-10'] }
          })));
        };
      `);
      try {
        const timeOrigin = await evalJS(`(() => {
          const location = { name: '北京', lat: 39.9, lon: 116.4, language: 'zh-CN', timestamp: Date.now() };
          storageSet(CONFIG.KEYS.LANGUAGE, 'zh-CN');
          storageSet(CONFIG.KEYS.WEATHER_LOC, location);
          storageSet(CONFIG.KEYS.WEATHER_CACHE, {
            timestamp: Date.now(), location, current: { temp: 19 }, daily: [{ date: { toString: null }, tempMin: 18 }]
          });
          return performance.timeOrigin;
        })()`);
        await send('Page.reload');
        await waitFor(evalJS, `performance.timeOrigin !== ${timeOrigin} &&
          document.querySelector('#weatherTemp')?.textContent === '24°' &&
          JSON.parse(localStorage.getItem('glass_weather_cache'))?.current.temp === 24`);
        assert.equal(await evalJS('window.tempBeforeForecast'), '--°');
      } finally {
        await removeForecastStub();
      }
    });
  } finally {
    await removeFetchStub?.().catch(() => {});
    await chrome.close().catch(() => {});
    await server.close().catch(() => {});
  }
});

test('重置天气中止旧请求并阻止迟到结果回写', async t => {
  const { server, chrome, evalJS } = await launchSession();
  t.after(async () => {
    await chrome.close();
    await server.close();
  });
  await evalJS(`(() => {
      const old = {name:'重置前地点',lat:1,lon:2,timestamp:1};
      storageSet(CONFIG.KEYS.WEATHER_LOC, old);
      storageSet(CONFIG.KEYS.WEATHER_CACHE,{timestamp:1,location:old,current:{temp:22},daily:[]});
      renderWeatherCapsule(storageGet(CONFIG.KEYS.WEATHER_CACHE));
      renderWeatherPopover(storageGet(CONFIG.KEYS.WEATHER_CACHE));
      window.fetch = async (url, {signal}) => {
          if (url.includes('/forecast?')) return {ok:false,status:503};
          if (url.includes('myip.ipip.net')) return {ok:false,status:503};
          if (url.includes('ipwho.is')) return new Promise(resolve => {
              window.resetWeatherSignal = signal;
              window.releaseOldLocation = () => resolve({ok:true,json:async()=>({success:true,city:'迟到地点',latitude:40,longitude:50})});
          });
          throw new Error('Unexpected URL: ' + url);
      };
      window.oldWeatherTask = updateWeather(false);
  })()`);
  await waitFor(evalJS, '!!window.releaseOldLocation');
  await evalJS(`(async () => { await openEditModal(); resetAllSettings(); dom.confirmOkBtn.click(); })()`);
  await waitFor(evalJS, '!state.editOpen && resetWeatherSignal.aborted');
  const empty = `!isFetchingWeather && !storageGet(CONFIG.KEYS.WEATHER_LOC) && !storageGet(CONFIG.KEYS.WEATHER_CACHE)
      && dom.weatherTemp.textContent === '--°' && !dom.weatherPopover.textContent.includes('重置前地点')`;
  assert.equal(await evalJS(empty), true);
  await evalJS(`(async () => { releaseOldLocation(); await oldWeatherTask; })()`);
  assert.equal(await evalJS(empty), true);
});
