/** 验证天气胶囊交互、弹窗布局规范、动态演化图标及休眠唤醒感知。 */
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

    await t.test('天气弹窗 2×2 网格布局与工位优先级规范', async () => {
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

      const domCheck = await evalJS(`(() => {
        const pop = document.getElementById('weatherPopover');
        if (!pop) return null;
        const text = pop.innerText || '';
        const cards = pop.querySelectorAll('.glass-subcard');
        return {
          hasLocation: text.includes('中国 · 上海市'),
          hasTemp: text.includes('31°C') && text.includes('体感 36°') && !text.includes('体感 36°C'),
          cardCount: cards.length,
          card0: cards[0] ? cards[0].innerText.replace(/\\s+/g, ' ') : '',
          card1: cards[1] ? cards[1].innerText.replace(/\\s+/g, ' ') : '',
          card2: cards[2] ? cards[2].innerText.replace(/\\s+/g, ' ') : '',
          card3: cards[3] ? cards[3].innerText.replace(/\\s+/g, ' ') : '',
          hasUmbrella: ['🌂', '☂️', '☔️'].some(icon => text.includes(icon) || [...pop.querySelectorAll('img[data-icon]')].some(img => img.dataset.icon === icon))
        };
      })()`);

      const gridOrderOk = domCheck && domCheck.hasLocation && domCheck.hasTemp && domCheck.cardCount === 4 && domCheck.hasUmbrella
        && domCheck.card0.includes('相对湿度') && domCheck.card1.includes('实时风速') && domCheck.card2.includes('降水概率')
        && (domCheck.card3.includes('今日日落') || domCheck.card3.includes('明日日出') || domCheck.card3.includes('今日日出'));

      assert.ok(gridOrderOk, `cards: [${domCheck?.card0}] [${domCheck?.card1}] [${domCheck?.card2}] [${domCheck?.card3}]`);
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

    await t.test('天气弹窗内原位切换摄氏度/华氏度并即时换算', async () => {
      await evalJS(`document.getElementById('tempUnitToggleBtn').click()`);
      await waitFor(evalJS, `(document.getElementById('weatherPopover')?.innerText || '').includes('88°F')`);
      const fahrenheitState = await evalJS(`({
        popover: document.getElementById('weatherPopover').innerText,
        capsule: document.getElementById('weatherTemp').textContent,
        storage: storageGet(CONFIG.KEYS.TEMP_UNIT)
      })`);
      assert.ok(fahrenheitState.popover.includes('88°F') && fahrenheitState.popover.includes('体感 97°') && !fahrenheitState.popover.includes('体感 97°F'));
      assert.equal(fahrenheitState.capsule, '88°');
      assert.equal(fahrenheitState.storage, 'F');

      await evalJS(`document.getElementById('tempUnitToggleBtn').click()`);
      await waitFor(evalJS, `(document.getElementById('weatherPopover')?.innerText || '').includes('31°C')`);
      const celsiusState = await evalJS(`({
        popover: document.getElementById('weatherPopover').innerText,
        capsule: document.getElementById('weatherTemp').textContent,
        storage: storageGet(CONFIG.KEYS.TEMP_UNIT)
      })`);
      assert.ok(celsiusState.popover.includes('31°C') && celsiusState.popover.includes('体感 36°') && !celsiusState.popover.includes('体感 36°C'));
      assert.equal(celsiusState.capsule, '31°');
      assert.equal(celsiusState.storage, 'C');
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

    await t.test('相对湿度、实时风速与降水雨伞 9 阶形态动态演化', async () => {
      const dynamicIconsCheck = await evalJS(`(() => {
        // 干燥 + 微风 + 低降水
        renderWeatherPopover({
          location: { name: '北京' },
          current: { temp: 22, apparent: 23, weatherText: '晴', icon: '☀️', humidity: 20, windSpeed: 2.3, pop: 10, sunriseToday: '05:35', sunsetToday: '18:59' },
          daily: []
        });
        const htmlDry = document.getElementById('weatherPopover').innerHTML;
        const hasDryCactus = htmlDry.includes('🌵');
        const hasLowWindLeaf = htmlDry.includes('🍃');
        const hasLowPopFoldedUmbrella = htmlDry.includes('🌂');

        // 舒适湿度 + 清风 + 中降水
        renderWeatherPopover({
          location: { name: '杭州' },
          current: { temp: 24, apparent: 25, weatherText: '多云', icon: '⛅', humidity: 55, windSpeed: 22.0, pop: 35, sunriseToday: '05:35', sunsetToday: '18:59' },
          daily: []
        });
        const htmlMid = document.getElementById('weatherPopover').innerHTML;
        const hasComfortHumidity = htmlMid.includes('💧');
        const hasMidWindStreamer = htmlMid.includes('🎏');
        const hasMidPopUmbrella = htmlMid.includes('☂️');

        // 潮湿 + 暴风 + 强降水
        renderWeatherPopover({
          location: { name: '广州' },
          current: { temp: 30, apparent: 35, weatherText: '雷阵雨', icon: '⛈️', humidity: 85, windSpeed: 55.0, pop: 80, sunriseToday: '05:35', sunsetToday: '18:59' },
          daily: []
        });
        const htmlWet = document.getElementById('weatherPopover').innerHTML;
        const hasWetSplashes = htmlWet.includes('💦');
        const hasHighWindTornado = htmlWet.includes('🌪️');
        const hasRainUmbrella = htmlWet.includes('☔️');

        return {
          hasLowPopFoldedUmbrella, hasMidPopUmbrella, hasRainUmbrella,
          hasDryCactus, hasComfortHumidity, hasWetSplashes,
          hasLowWindLeaf, hasMidWindStreamer, hasHighWindTornado
        };
      })()`);

      assert.ok(dynamicIconsCheck.hasLowPopFoldedUmbrella);
      assert.ok(dynamicIconsCheck.hasMidPopUmbrella);
      assert.ok(dynamicIconsCheck.hasRainUmbrella);
      assert.ok(dynamicIconsCheck.hasDryCactus);
      assert.ok(dynamicIconsCheck.hasComfortHumidity);
      assert.ok(dynamicIconsCheck.hasWetSplashes);
      assert.ok(dynamicIconsCheck.hasLowWindLeaf);
      assert.ok(dynamicIconsCheck.hasMidWindStreamer);
      assert.ok(dynamicIconsCheck.hasHighWindTornado);
    });

    await t.test('缺少日期的旧缓存预报标签按顺序呈现', async () => {
      const weekdayLabels = await evalJS(`(() => {
        renderWeatherPopover({
          location: { name: '上海市' },
          current: { temp: 28, apparent: 30, weatherText: '多云', icon: '⛅', pop: 10, humidity: 50, windSpeed: 3, sunsetToday: '18:59' },
          daily: [
            { label: '今天', icon: '⛅', text: '多云', tempMin: 22, tempMax: 30 },
            { label: '明天', icon: '🌦️', text: '阵雨', tempMin: 23, tempMax: 29 },
            { label: '周四', icon: '🌧️', text: '小雨', tempMin: 21, tempMax: 28 },
            { label: '周五', icon: '☀️', text: '晴', tempMin: 20, tempMax: 31 }
          ]
        });
        openWeatherPopover();
        const labels = [...document.querySelectorAll('#weatherPopover [class*="space-y"] > div > span.w-10:first-child')].map(s => (s.innerText || s.textContent).trim());
        return labels;
      })()`);

      assert.deepEqual(weekdayLabels, ['今天', '明天', '周四', '周五']);
    });

    await t.test('标签页休眠唤醒感知与天气/时钟即时对齐', async () => {
      const wakeupSyncCheck = await evalJS(`(() => {
        return (async () => {
          let fetchCount = 0;
          const origFetch = window.fetch;

          window.fetch = async (url, opts) => {
            fetchCount++;
            return {
              ok: true,
              json: async () => ({
                current: {
                  temperature_2m: 26,
                  apparent_temperature: 27,
                  is_day: 1,
                  precipitation: 0,
                  weather_code: 0,
                  wind_speed_10m: 4.2,
                  relative_humidity_2m: 50
                },
                daily: {
                  time: ['2026-08-19'],
                  weather_code: [0],
                  temperature_2m_max: [28],
                  temperature_2m_min: [22],
                  precipitation_probability_max: [10],
                  sunrise: ['2026-08-19T05:30'],
                  sunset: ['2026-08-19T18:50']
                }
              })
            };
          };

          try {
            // 缓存有效（< 15 分钟）切回前台：0 网络请求
            const recentCache = {
              timestamp: Date.now() - (5 * 60 * 1000),
              location: { name: '北京', fullName: '中国 · 北京市', lat: 39.9, lon: 116.4 },
              current: { temp: 25, apparent: 26, weatherText: '晴', icon: '☀️', humidity: 45, windSpeed: 3.0, pop: 0 },
              daily: []
            };
            storageSet('glass_weather_cache', recentCache);
            fetchCount = 0;
            document.dispatchEvent(new Event('visibilitychange'));
            await new Promise(r => setTimeout(r, 60));
            const validCacheNoFetch = fetchCount === 0;

            const waitCacheRefresh = async (minTimestamp, timeoutMs = 2000) => {
              const deadline = Date.now() + timeoutMs;
              while (Date.now() < deadline) {
                const cached = storageGet('glass_weather_cache', null);
                if (fetchCount > 0 && cached && cached.timestamp > minTimestamp) return cached;
                await new Promise(r => setTimeout(r, 10));
              }
              return storageGet('glass_weather_cache', null);
            };

            // 缓存过期（> 15 分钟）切回前台：发起刷新
            const expiredCache = {
              timestamp: Date.now() - (120 * 60 * 1000),
              location: { name: '北京', fullName: '中国 · 北京市', lat: 39.9, lon: 116.4 },
              current: { temp: 20, apparent: 20, weatherText: '阴', icon: '☁️', humidity: 60, windSpeed: 2.0, pop: 10 },
              daily: []
            };
            storageSet('glass_weather_cache', expiredCache);
            storageSet('glass_weather_loc_cache', expiredCache.location);
            fetchCount = 0;
            document.dispatchEvent(new Event('visibilitychange'));
            const updatedCache = await waitCacheRefresh(expiredCache.timestamp);
            const expiredCacheAutoRefreshed = fetchCount > 0 && updatedCache && (Date.now() - updatedCache.timestamp < 1500);

            // 时钟即时修复
            if (dom.clock) dom.clock.textContent = '00:00:00';
            document.dispatchEvent(new Event('visibilitychange'));
            const clockSynced = dom.clock && dom.clock.textContent !== '00:00:00';

            // BFCache pageshow 唤醒感知
            const expiredCachePageshow = {
              timestamp: Date.now() - (120 * 60 * 1000),
              location: { name: '上海', fullName: '中国 · 上海市', lat: 31.2, lon: 121.5 },
              current: { temp: 22, apparent: 22, weatherText: '多云', icon: '⛅', humidity: 55, windSpeed: 2.5, pop: 5 },
              daily: []
            };
            storageSet('glass_weather_cache', expiredCachePageshow);
            storageSet('glass_weather_loc_cache', expiredCachePageshow.location);
            fetchCount = 0;
            window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
            const updatedPageshowCache = await waitCacheRefresh(expiredCachePageshow.timestamp);
            const pageshowExpiredAutoRefreshed = fetchCount > 0 && updatedPageshowCache && (Date.now() - updatedPageshowCache.timestamp < 1500);

            return {
              validCacheNoFetch,
              expiredCacheAutoRefreshed,
              clockSynced,
              pageshowExpiredAutoRefreshed
            };
          } finally {
            window.fetch = origFetch;
          }
        })();
      })()`);

      assert.ok(wakeupSyncCheck.validCacheNoFetch);
      assert.ok(wakeupSyncCheck.expiredCacheAutoRefreshed);
      assert.ok(wakeupSyncCheck.clockSynced);
      assert.ok(wakeupSyncCheck.pageshowExpiredAutoRefreshed);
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

    await t.test('拒绝异常预报，重载时跳过历史坏缓存并自动刷新', async () => {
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
        const beforeReload = await evalJS(`(async () => {
          const location = { name: '北京', lat: 39.9, lon: 116.4, language: 'zh-CN', timestamp: Date.now() };
          const goodCache = { timestamp: Date.now(), location, current: { temp: 21 }, daily: [] };
          storageSet(CONFIG.KEYS.LANGUAGE, 'zh-CN');
          storageSet(CONFIG.KEYS.WEATHER_LOC, location);
          storageSet(CONFIG.KEYS.WEATHER_CACHE, goodCache);
          renderWeatherCapsule(goodCache);
          window.fetch = async url => new Response(JSON.stringify(String(url).includes('/forecast?')
            ? { current: { temperature_2m: 19 }, daily: { time: [{ toString: null }] } } : {}));
          await updateWeather(true);
          const result = {
            stored: storageGet(CONFIG.KEYS.WEATHER_CACHE).current.temp,
            visible: dom.weatherTemp.textContent,
            timeOrigin: performance.timeOrigin
          };
          storageSet(CONFIG.KEYS.WEATHER_CACHE, {
            ...goodCache, current: { temp: 19 }, daily: [{ date: { toString: null }, tempMin: 18 }]
          });
          return result;
        })()`);
        assert.equal(beforeReload.stored, 21);
        assert.equal(beforeReload.visible, '21°');
        await send('Page.reload');
        await waitFor(evalJS, `performance.timeOrigin !== ${beforeReload.timeOrigin} &&
          document.querySelector('#weatherTemp')?.textContent === '24°' &&
          JSON.parse(localStorage.getItem('glass_weather_cache'))?.current.temp === 24`);
        assert.equal(await evalJS('window.tempBeforeForecast'), '--°');
      } finally {
        await removeForecastStub();
      }
    });

    await t.test('daily 含 null 损坏缓存启动后不阻断交互且可正常打开设置', async () => {
      const exceptions = [];
      const stopExceptions = send('Runtime.exceptionThrown', event => exceptions.push(event.exceptionDetails));
      const removeNullCacheScript = await addNewDocumentScript(send,
        "window.__AUDIT_RELOAD__=true;localStorage.setItem('glass_weather_cache',JSON.stringify({timestamp:Date.now(),current:{temp:20},daily:[null]}));");
      try {
        await send('Page.reload');
        await waitFor(evalJS, "window.__AUDIT_RELOAD__ && typeof state !== 'undefined' && document.getElementById('bookmarks').children.length > 0");
        await evalJS('dom.editBookmarksBtn.click()');
        await waitFor(evalJS, 'state.editOpen && document.getElementById("editModal").open');
        await evalJS('cancelEditModal()');
        assert.deepEqual(exceptions, []);
      } finally {
        stopExceptions();
        await removeNullCacheScript();
      }
    });
  } finally {
    await removeFetchStub?.().catch(() => {});
    await chrome.close().catch(() => {});
    await server.close().catch(() => {});
  }
});

test('天气请求共享与刷新互斥', async t => {
  const { server, chrome, send, evalJS } = await launchSession();
  t.after(async () => {
    await chrome.close();
    await server.close();
  });
  await send('Network.enable');

  await t.test('天气首屏缓存只读取一次并延迟渲染详情', async () => {
    await send('Network.setBypassServiceWorker', { bypass: true });
    const removeWeatherReadProbe = await addNewDocumentScript(send, `
        localStorage.setItem('glass_weather_cache', JSON.stringify({timestamp:Date.now(),current:{temp:20},daily:[]}));
        window.weatherStartupReads = {cache:0, unit:0};
        window.originalWeatherGetItem = Storage.prototype.getItem;
        Storage.prototype.getItem = function(key) {
            if (key === 'glass_weather_cache') weatherStartupReads.cache++;
            if (key === 'glass_temp_unit') weatherStartupReads.unit++;
            return originalWeatherGetItem.call(this, key);
        };
    `);
    try {
        await send('Page.reload');
        await waitFor(evalJS, 'window.weatherStartupReads && typeof updateWeather === "function" && dom.weatherTemp?.textContent === "20°" && !isFetchingWeather');
        assert.deepEqual(await evalJS('(Storage.prototype.getItem = originalWeatherGetItem, weatherStartupReads)'),
            {cache:2, unit:2}, '首帧脚本与主应用各读取一次天气和单位');
        assert.deepEqual(await evalJS(`(() => {
            const before = dom.weatherPopover.childElementCount;
            dom.weatherBtn.click();
            const opened = dom.weatherPopover.querySelector('#tempUnitToggleBtn')?.textContent;
            dom.weatherBtn.click();
            return [before, opened];
        })()`), [0, '20°C'], '缓存天气详情延迟到首次打开时渲染');
    } finally {
        await removeWeatherReadProbe();
        await send('Network.setBypassServiceWorker', { bypass: false });
    }
  });

  await t.test('天气定位共享刷新、零坐标校验及重置后中止回写', async () => {
    await evalJS(`(() => {
        window.performanceOriginalFetch = window.fetch;
        window.performanceWeatherRequests = [];
        const oldLoc = {name:'旧地点',lat:31,lon:121,timestamp:1};
        storageSet(CONFIG.KEYS.WEATHER_LOC, oldLoc);
        storageSet(CONFIG.KEYS.WEATHER_CACHE, {timestamp:1,location:oldLoc,current:{temp:20},daily:[]});
        window.fetch = async url => {
            performanceWeatherRequests.push(url);
            if (url.includes('myip.ipip.net')) return new Promise(resolve => { window.resolvePerformanceLocation = resolve; });
            if (url.includes('geocoding-api')) return {ok:true,json:async()=>({results:[{country:'中国',admin1:'上海市',name:'上海',latitude:32,longitude:122}]})};
            if (url.includes('/forecast?')) return {ok:true,json:async()=>({
                current:{temperature_2m:url.includes('latitude=32&') ? 29 : 21,weather_code:0,is_day:1},daily:{}
            })};
            throw new Error('Unexpected weather URL: ' + url);
        };
        window.performanceWeatherUpdate = updateWeather(false);
    })()`);
    await waitFor(evalJS, 'dom.weatherTemp.textContent === "21°"');
    assert.equal(await evalJS('storageGet(CONFIG.KEYS.WEATHER_CACHE).current.temp'), 20);
    const pending = await evalJS(`({busy:isFetchingWeather, shared:updateWeather(false) === performanceWeatherUpdate,
        forecasts:performanceWeatherRequests.filter(url=>url.includes('/forecast?')).length})`);
    assert.deepEqual(pending, {busy:true, shared:true, forecasts:1});
    await evalJS(`(async () => {
        resolvePerformanceLocation({ok:true,json:async()=>({ret:'ok',data:{location:['中国','上海市','上海市']}})});
        await performanceWeatherUpdate;
    })()`);
    assert.deepEqual(await evalJS(`({busy:isFetchingWeather, temp:storageGet(CONFIG.KEYS.WEATHER_CACHE).current.temp,
        forecasts:performanceWeatherRequests.filter(url=>url.includes('/forecast?')).length})`), {busy:false,temp:29,forecasts:2});
    assert.equal(await evalJS(`(async () => {
        let failures = 0;
        window.fetch = async () => { failures++; throw new Error('offline'); };
        storageSet(CONFIG.KEYS.WEATHER_CACHE, {...storageGet(CONFIG.KEYS.WEATHER_CACHE),timestamp:1});
        try { await updateWeather(false); await updateWeather(false); return failures === 2 && !isFetchingWeather; }
        finally { window.fetch = performanceOriginalFetch; }
    })()`), true);
    console.log('✅ 天气先显示旧地点预报，重新定位全程共享刷新任务，新地点仅请求一次，失败后可重试');
    const zeroCoordinates = await evalJS(`(async () => {
        const originalFetch = window.fetch;
        const getItem = Storage.prototype.getItem;
        let unitReads = 0;
        const requests = [];
        const location = {name:'赤道', fullName:'赤道', lat:0, lon:0, language:'zh-CN', timestamp:Date.now()};
        const forecast = {current:{temperature_2m:26,weather_code:0}, daily:{}};
        try {
            window.fetch = async url => {
                requests.push(url);
                if (url.includes('/forecast?')) return {ok:true,json:async()=>forecast};
                throw new Error('location offline');
            };
            storageSet(CONFIG.KEYS.WEATHER_LOC, location);
            storageSet(CONFIG.KEYS.WEATHER_CACHE, {timestamp:1,location,current:{temp:20},daily:[]});
            Storage.prototype.getItem = function(key) {
                if (key === CONFIG.KEYS.TEMP_UNIT) unitReads++;
                return getItem.call(this, key);
            };
            await updateWeather(false);
            Storage.prototype.getItem = getItem;
            const cached = requests.length === 1 && requests[0].includes('latitude=0&longitude=0&')
                && storageGet(CONFIG.KEYS.WEATHER_CACHE).current.temp === 26;

            requests.length = 0;
            await updateWeather(true);
            const fallback = requests.some(url => url.includes('latitude=0&longitude=0&'));

            storageRemove(CONFIG.KEYS.WEATHER_LOC);
            storageRemove(CONFIG.KEYS.WEATHER_CACHE);
            requests.length = 0;
            let coordinates = [0, 0];
            window.fetch = async url => {
                requests.push(url);
                if (url.includes('/forecast?')) return {ok:true,json:async()=>forecast};
                if (url.includes('ipwho.is')) return {ok:true,json:async()=>({success:true,latitude:coordinates[0],longitude:coordinates[1],city:'赤道'})};
                throw new Error('primary location offline');
            };
            await updateWeather(true);
            const located = storageGet(CONFIG.KEYS.WEATHER_CACHE)?.location;
            const acceptedZero = located?.lat === 0 && located?.lon === 0
                && requests.some(url => url.includes('latitude=0&longitude=0&'));
            coordinates = [91, 181];
            requests.length = 0;
            await updateWeather(true);
            return {cached, unitReads, fallback, located:acceptedZero,
                rejectedOutOfRange:storageGet(CONFIG.KEYS.WEATHER_LOC)?.lat === 0
                    && !requests.some(url => url.includes('latitude=91&longitude=181&'))};
        } finally { window.fetch = originalFetch; Storage.prototype.getItem = getItem; }
    })()`);
    assert.deepEqual(zeroCoordinates, {cached:true, unitReads:1, fallback:true, located:true, rejectedOutOfRange:true});
    console.log('✅ 零经纬度可复用缓存、定位失败时回退，并接受 IP 定位返回的零坐标');

    await evalJS(`(() => {
        window.resetWeatherOriginalFetch = window.fetch;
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
    await evalJS('window.fetch = resetWeatherOriginalFetch');
    console.log('✅ 恢复默认立即清空天气，旧定位返回后也不能回写或复原界面');
  });
});
