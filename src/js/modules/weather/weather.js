import { t, getLocale } from '../../core/i18n.js';
import { weatherTime, getForecastPeriod } from '../../utils/weather-model.js';
import { CONFIG } from '../../config/constants.js';
import { getWeatherTempUnit, weatherNum, toDisplayTemp } from '../../utils/weather-data.js';
import { escapeHtml } from '../../utils/helpers.js';
import { storageSet, storageRemove } from '../../utils/storage.js';
import { dom } from '../../state/dom.js';
import { OverlayStack } from '../../core/overlay-stack.js';
import { forecastLabel, getWeatherIconHTML, renderWeatherCapsuleView, weatherDescription } from '../../utils/weather-view.js';
import {
    anySignal, hasWeatherCoordinates, isWeatherCacheFresh, readWeatherLocation, readWeatherCache,
    matchesForecastLocation, resolveWeatherLocation, fetchWeatherForecast
} from './weather-service.js';

export function openWeatherPopover() {
    const popover = dom.weatherPopover;
    const btn = dom.weatherBtn;
    if (!popover || !btn || OverlayStack.has('weatherPopover') ||
        !OverlayStack.push('weatherPopover', closeWeatherPopover, btn, popover)) return;
    if (currentWeatherData) displayWeather(currentWeatherData);
    else if (!popover.firstElementChild) renderWeatherPopover(null);
}

export function closeWeatherPopover() {
    OverlayStack.pop('weatherPopover');
}

export function toggleWeatherPopover() {
    if (OverlayStack.has('weatherPopover')) {
        closeWeatherPopover();
    } else {
        openWeatherPopover();
    }
}

/** @type {import('../../types').WeatherData | null} */
let currentWeatherData = null;

function toggleTempUnit() {
    /** @type {'C' | 'F'} */
    let unit = getWeatherTempUnit();
    const nextUnit = unit === 'F' ? 'C' : 'F';
    if (storageSet(CONFIG.KEYS.TEMP_UNIT, nextUnit)) unit = nextUnit;
    const data = currentWeatherData || readWeatherCache();
    if (data) displayWeather(data, unit);
}

/** @param {import('../../types').WeatherData | null | undefined} data @param {'C' | 'F'} [unit] */
export function renderWeatherCapsule(data, unit) {
    if (!dom.weatherWidget) return;
    if (data?.current) currentWeatherData = data;
    renderWeatherCapsuleView(dom, data, unit ?? getWeatherTempUnit());
}

let lastRenderedPopoverSignature = '';
/** @type {ReturnType<typeof mountWeatherView> | null} */
let weatherView = null;

/** @param {HTMLElement} popover */
function mountWeatherView(popover) {
    popover.innerHTML = `
        <div data-weather-status></div>
        <div data-weather-data hidden>
            <div class="flex items-center justify-between pb-2.5 mb-3 border-b border-white/10">
                <div class="flex items-center gap-1.5 min-w-0 pr-2">
                    <span class="text-xs text-white/50 shrink-0 flex items-center justify-center">${getWeatherIconHTML('📍', 'size-3.5')}</span>
                    <span data-weather-location class="text-xs font-semibold text-white/90 truncate"></span>
                </div>
                <button id="weatherRefreshBtn" type="button" class="group size-7 rounded-full bg-white/5 hover:bg-white/15 text-white flex items-center justify-center glass-interactive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 shrink-0 aria-disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:pointer-events-none" title="${escapeHtml(t('ui.refresh.weather'))}" aria-label="${escapeHtml(t('ui.refresh.weather'))}">
                    <svg class="size-3.5 pointer-events-none opacity-70 group-hover:opacity-100" aria-hidden="true"><use href="#icon-refresh"/></svg>
                </button>
            </div>
            <div class="flex items-center justify-between gap-3 mb-3 px-1">
                <div class="flex items-center gap-3 min-w-0">
                    <span data-weather-icon class="text-3xl sm:text-4xl leading-none select-none shrink-0 flex items-center justify-center"></span>
                    <div class="min-w-0">
                        <button type="button" id="tempUnitToggleBtn" class="text-2xl font-normal tracking-tight text-white leading-none cursor-pointer select-none rounded hover:opacity-85 transition-opacity inline-block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60" title="${escapeHtml(t('weather.toggle.unit'))}" aria-label="${escapeHtml(t('weather.toggle.unit'))}"><span class="font-bold">--</span><span class="text-base font-normal text-white/70">°C</span></button>
                        <div data-weather-current class="text-xs text-white/75 mt-1${getLocale() === 'zh-CN' ? ' flex flex-wrap items-baseline gap-x-1' : ''}"></div>
                    </div>
                </div>
                <div data-weather-range class="text-right text-xs text-white/60 shrink-0 whitespace-nowrap"></div>
            </div>
            <div data-weather-stats class="grid grid-cols-2 gap-2 mb-3"></div>
            <div class="space-y-1.5 pt-2 border-t border-white/10">
                <div class="flex items-center justify-between gap-2 px-1 mb-1">
                    <span class="text-2xs text-white/50 font-medium">${escapeHtml(t('ui.upcoming.forecast'))}</span>
                    <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" class="shrink-0 text-2xs text-white/50 hover:text-white/80 transition-colors rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60" aria-label="${escapeHtml(t('ui.weather.data.open.meteo.opens.in'))}">Open-Meteo</a>
                </div>
                <div data-weather-forecast class="space-y-1.5"></div>
            </div>
        </div>
    `;
    /** @param {string} selector */
    const find = selector => /** @type {HTMLElement} */ (popover.querySelector(selector));
    return {
        popover, status: find('[data-weather-status]'), body: find('[data-weather-data]'),
        location: find('[data-weather-location]'), icon: find('[data-weather-icon]'),
        temp: find('#tempUnitToggleBtn'), current: find('[data-weather-current]'),
        range: find('[data-weather-range]'), stats: find('[data-weather-stats]'),
        forecast: find('[data-weather-forecast]')
    };
}

function getWeatherView() {
    const popover = dom.weatherPopover;
    if (!popover) return null;
    if (weatherView?.popover !== popover) {
        weatherView = mountWeatherView(popover);
        lastRenderedPopoverSignature = '';
    }
    return weatherView;
}

/** @param {string} signature @param {string} html */
function showWeatherStatus(signature, html) {
    const view = getWeatherView();
    if (!view || signature === lastRenderedPopoverSignature) return;
    lastRenderedPopoverSignature = signature;
    view.body.hidden = true;
    view.status.hidden = false;
    view.status.innerHTML = html;
}

function renderWeatherError(empty = false) {
    showWeatherStatus(empty ? 'empty' : 'error', `
        <div class="p-4 text-center space-y-2 flex flex-col items-center justify-center select-none">
            <div class="flex items-center justify-center">${getWeatherIconHTML('📡', 'size-7')}</div>
            <div class="text-xs text-white/80 font-medium">${escapeHtml(t(empty ? 'ui.no.data' : 'ui.weather.unavailable'))}</div>
            ${empty ? '' : `<div class="text-2xs text-white/50 leading-relaxed">${escapeHtml(t('ui.check.your.connection.or.location.access'))}</div>`}
            <button id="weatherErrorRetryBtn" type="button" class="settings-action mt-1 px-3.5 py-1.5 text-xs font-medium glass-interactive flex items-center justify-center gap-1.5 mx-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60">
                ${getWeatherIconHTML('🔄', 'size-3.5')} ${escapeHtml(t('ui.reload'))}
            </button>
        </div>
    `);
}

/**
 * @param {string} icon
 * @param {string} label
 * @param {string | number} val
 */
function weatherStatCardHTML(icon, label, val) {
    return `
        <div class="p-2 glass-subcard flex items-center gap-2">
            <span class="text-sm select-none">${icon}</span>
            <div class="min-w-0">
                <div class="text-2xs text-white/50 leading-tight">${escapeHtml(label)}</div>
                <div class="text-xs font-semibold text-white/90 leading-tight mt-0.5">${escapeHtml(String(val))}</div>
            </div>
        </div>
    `;
}

/** @param {{ label: string, icon: string, text: string, tempMin: number | '--', tempMax: number | '--' }} day */
function weatherForecastRowHTML(day) {
    return `
        <div class="flex items-center justify-between text-xs py-1 px-1.5 apple-radius hover:bg-white/5 transition-colors">
            <span class="w-10 text-white/70 font-medium shrink-0">${escapeHtml(day.label)}</span>
            <div class="flex items-center gap-2 flex-1 min-w-0 pl-7 sm:pl-8">
                <span class="w-5 text-center select-none shrink-0 flex items-center justify-center">${getWeatherIconHTML(day.icon, 'size-4')}</span>
                <span class="text-2xs text-white/60 truncate">${escapeHtml(day.text)}</span>
            </div>
            <span class="w-16 text-right tabular-nums text-white/80 shrink-0">${day.tempMin}° ~ ${day.tempMax}°</span>
        </div>
    `;
}

/** @param {import('../../types').WeatherData | null | undefined} data @param {'C' | 'F'} [unit] */
export function renderWeatherPopover(data, unit) {
    if (!data?.current) {
        showWeatherStatus('loading', `
            <div class="p-4 text-center flex flex-col items-center justify-center gap-2.5 select-none w-full">
                <div class="size-5 border-2 border-white/25 border-t-white rounded-full animate-spin"></div>
                <div class="space-y-0.5">
                    <div class="text-xs text-white/80 font-medium">${escapeHtml(t('ui.loading.weather'))}</div>
                    <div class="text-2xs text-white/45">${escapeHtml(t('ui.finding.your.location.and.updating.weather'))}</div>
                </div>
            </div>
        `);
        return;
    }

    const view = getWeatherView();
    if (!view) return;
    currentWeatherData = data;
    unit ??= getWeatherTempUnit();
    const raw = data.current;
    const isChinese = getLocale() === 'zh-CN';
    const period = getForecastPeriod(data, new Date());
    const location = data.location?.fullName || data.location?.name || '';
    const temp = toDisplayTemp(raw.temp, unit);
    const apparent = toDisplayTemp(raw.apparent ?? raw.temp, unit);
    const humidity = Math.round(weatherNum(raw.humidity, NaN));
    const windSpeed = Math.round(weatherNum(raw.windSpeed, NaN) * 10) / 10;
    const icon = typeof raw.icon === 'string' && raw.icon ? raw.icon : '⛅';
    const weatherText = raw.weatherCode === undefined && isChinese && typeof raw.weatherText === 'string' && raw.weatherText
        ? raw.weatherText : weatherDescription(raw.weatherCode);
    const days = period.days.slice(0, CONFIG.WEATHER.FORECAST_DISPLAY_DAYS).map((d, index) => ({
        label: forecastLabel(d.date, d.date ? (d.date === period.date ? 0 : d.date === period.tomorrow ? 1 : 2) : index)
            || (typeof d.label === 'string' ? d.label.slice(0, CONFIG.WEATHER.LABEL_MAX_CHARS) : ''),
        icon: (typeof d.icon === 'string' && d.icon) ? d.icon : '⛅',
        text: (d.weatherCode !== undefined ? weatherDescription(d.weatherCode) : '')
            || (typeof d.text === 'string' ? d.text.slice(0, CONFIG.SECURITY.MAX_DESC_CHARS) : ''),
        tempMax: toDisplayTemp(d.tempMax, unit),
        tempMin: toDisplayTemp(d.tempMin, unit)
    }));
    const sun = period.sun;
    const sunrise = sun?.kind === 'sunrise';
    const sunDate = sun?.dateTime?.slice(0, 10);
    const sunLabel = sunDate === period.date
        ? t(sunrise ? 'ui.sunrise.today' : 'ui.sunset.today')
        : sunrise && sunDate === period.tomorrow ? t('ui.sunrise.tomorrow')
        : t(sunrise ? 'weather.nextSunrise' : sunDate ? 'weather.nextSunset' : 'weather.sunEvent');
    const sunTime = weatherTime(sun?.dateTime?.slice(11));
    const chance = weatherNum(period.pop, NaN);
    const pop = Number.isFinite(chance) ? Math.max(0, Math.min(100, chance)) : NaN;

    const sig = JSON.stringify([unit, location, temp, apparent, humidity, windSpeed, icon, weatherText, sunLabel, sunTime, pop, days,
        period.today?.tempMax, period.today?.tempMin]);
    if (sig === lastRenderedPopoverSignature) return;
    lastRenderedPopoverSignature = sig;
    if (!view.status.hidden) view.status.innerHTML = '';
    view.status.hidden = true;
    view.body.hidden = false;
    view.location.textContent = location;
    view.location.title = location;
    view.icon.innerHTML = getWeatherIconHTML(icon, 'size-10 sm:size-12');
    view.temp.innerHTML = `<span class="font-bold">${temp}</span><span class="text-base font-normal text-white/70">°${unit}</span>`;
    view.current.innerHTML = `<span>${escapeHtml(weatherText)}</span>
        ${isChinese ? '<span aria-hidden="true">·</span>' : ''}
        <span class="whitespace-nowrap${isChinese ? '' : ' block mt-0.5'}">${escapeHtml(t('weather.feels.like', { temperature: apparent }))}</span>`;
    view.range.innerHTML = period.today ? `<div>${escapeHtml(t('weather.high', { temperature: toDisplayTemp(period.today.tempMax, unit) }))}</div>
        <div>${escapeHtml(t('weather.low', { temperature: toDisplayTemp(period.today.tempMin, unit) }))}</div>` : '';
    const humIcon = humidity < CONFIG.WEATHER.HUMIDITY_LOW_THRESHOLD ? '🌵' : humidity > CONFIG.WEATHER.HUMIDITY_HIGH_THRESHOLD ? '💦' : '💧';
    const windIcon = windSpeed >= CONFIG.WEATHER.WIND_HIGH_THRESHOLD ? '🌪️' : windSpeed >= CONFIG.WEATHER.WIND_MID_THRESHOLD ? '🎏' : '🍃';
    const popIcon = pop >= CONFIG.WEATHER.POP_HIGH_THRESHOLD ? '☔️' : pop >= CONFIG.WEATHER.POP_MID_THRESHOLD ? '☂️' : '🌂';
    view.stats.innerHTML = `
        ${weatherStatCardHTML(getWeatherIconHTML(humIcon, 'size-4'), t('ui.humidity'), Number.isFinite(humidity) ? humidity + '%' : '--')}
        ${weatherStatCardHTML(getWeatherIconHTML(windIcon, 'size-4'), t('ui.wind.speed'), Number.isFinite(windSpeed) ? windSpeed + ' km/h' : '--')}
        ${weatherStatCardHTML(getWeatherIconHTML(popIcon, 'size-4'), t('ui.rain.chance'), Number.isFinite(pop) ? pop + '%' : '--')}
        ${weatherStatCardHTML(getWeatherIconHTML(sunrise ? '🌅' : '🌇', 'size-4'), sunLabel, sunTime)}
    `;
    view.forecast.innerHTML = days.map(weatherForecastRowHTML).join('');
}

/** @type {{ controller: AbortController, promise: Promise<void>, forced: boolean } | null} */
let weatherRefresh = null;

export function isFetchingWeather() {
    return weatherRefresh !== null;
}

export function resetWeather() {
    const previous = weatherRefresh;
    weatherRefresh = null;
    previous?.controller.abort();
    currentWeatherData = null;
    const results = [CONFIG.KEYS.WEATHER_LOC, CONFIG.KEYS.WEATHER_CACHE, CONFIG.KEYS.TEMP_UNIT].map(storageRemove);
    renderWeatherCapsule(null);
    const view = getWeatherView();
    if (view) {
        for (const part of [view.location, view.icon, view.temp, view.current, view.range, view.stats, view.forecast]) {
            part.textContent = '';
        }
        view.location.title = '';
    }
    renderWeatherError(true);
    return results.every(Boolean);
}

export function updateWeather(force = false, initial = false) {
    const paused = !force && typeof document !== 'undefined' && document.hidden;
    if (paused && !initial) return Promise.resolve();
    if (weatherRefresh) {
        if (!force || weatherRefresh.forced) return weatherRefresh.promise;
        const previous = weatherRefresh;
        weatherRefresh = null;
        previous.controller.abort();
    }
    const cache = readWeatherCache();
    if (initial && cache) displayWeather(cache);
    if (paused) return Promise.resolve();
    const locCache = readWeatherLocation();

    if (!force && cache && isWeatherCacheFresh(cache.timestamp, CONFIG.WEATHER.CACHE_TTL)
        && (cache.location?.language || 'zh-CN') === getLocale()
        && (!locCache || matchesForecastLocation(cache.location, locCache))) {
        if (!initial) displayWeather(cache);
        return Promise.resolve();
    }

    const controller = new AbortController();
    const promise = executeWeatherUpdate(cache, locCache, force, controller.signal).finally(() => {
        if (weatherRefresh?.controller === controller) weatherRefresh = null;
    });
    weatherRefresh = { controller, promise, forced: force };
    return promise;
}

/** @param {import('../../types').WeatherData} data @param {'C' | 'F'} [unit] */
function displayWeather(data, unit = getWeatherTempUnit()) {
    renderWeatherCapsule(data, unit);
    if (OverlayStack.has('weatherPopover')) renderWeatherPopover(data, unit);
}

/** @param {import('../../types').WeatherData | null} cache
 * @param {import('../../types').WeatherLocation | null} locCache
 * @param {boolean} force
 * @param {AbortSignal} signal
 */
async function executeWeatherUpdate(cache, locCache, force, signal) {
    const knownLoc = locCache ?? (hasWeatherCoordinates(cache?.location) ? cache.location : null);
    const provisional = new AbortController();
    let usable = currentWeatherData ?? cache;
    try {
        const forecastSignal = anySignal([signal, provisional.signal]);
        const earlyForecast = knownLoc && !force ? fetchWeatherForecast(knownLoc, forecastSignal).then(data => {
            if (!forecastSignal.aborted) {
                displayWeather(data);
                usable = data;
            }
            return data;
        }).catch(() => null) : null;
        const loc = await resolveWeatherLocation(locCache, force, signal).catch(() => knownLoc);
        signal.throwIfAborted();
        if (!loc) throw new Error('Weather location unavailable');
        if (loc !== locCache && loc !== knownLoc) storageSet(CONFIG.KEYS.WEATHER_LOC, loc);
        const sameCoordinates = knownLoc?.lat === loc.lat && knownLoc.lon === loc.lon;
        let data = earlyForecast && (sameCoordinates || matchesForecastLocation(knownLoc, loc))
            ? await earlyForecast : null;
        signal.throwIfAborted();
        provisional.abort();
        if (!data) {
            if (earlyForecast && sameCoordinates) throw new Error('Weather forecast unavailable');
            data = await fetchWeatherForecast(loc, signal);
        }
        signal.throwIfAborted();
        const confirmed = { ...data, location: loc };
        // 同一份预报在名称未变时沿用已显示的视图，但仍保存确认后的位置。
        if (data === currentWeatherData && data.location?.name === loc.name && data.location?.fullName === loc.fullName) {
            currentWeatherData = confirmed;
        } else {
            displayWeather(confirmed);
        }
        storageSet(CONFIG.KEYS.WEATHER_CACHE, confirmed);
    } catch (err) {
        if (signal.aborted) return;
        if (usable) {
            displayWeather(usable);
        } else {
            const weatherCity = dom.weatherCity;
            if (weatherCity) weatherCity.textContent = t('ui.no.data');
            dom.weatherBtn?.setAttribute('aria-label', t('ui.weather.open.current.conditions.and.forecast'));
            renderWeatherError();
        }
    } finally {
        provisional.abort();
    }
}

let popoverEventsBound = false;

/**
 * 委托处理天气弹窗内部的刷新与重试点击交互
 * @param {MouseEvent} e
 */
function handleWeatherPopoverClick(e) {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const unitBtn = /** @type {HTMLElement | null} */ (target.closest('#tempUnitToggleBtn'));
    if (unitBtn) {
        toggleTempUnit();
        return;
    }

    const retryBtn = /** @type {HTMLButtonElement | null} */ (target.closest('#weatherErrorRetryBtn'));
    if (retryBtn) {
        renderWeatherPopover(null);
        if (OverlayStack.has('weatherPopover') && !dom.weatherWidget?.contains(document.activeElement)) {
            dom.weatherBtn?.focus({ preventScroll: true });
        }
        updateWeather(true).catch(() => {});
        return;
    }

    const refBtn = /** @type {HTMLButtonElement | null} */ (target.closest('#weatherRefreshBtn'));
    if (refBtn) {
        if (refBtn.hasAttribute('aria-busy')) return;
        refBtn.setAttribute('aria-disabled', 'true');
        refBtn.setAttribute('aria-busy', 'true');
        const svg = refBtn.querySelector('svg');
        svg?.classList.add('weather-spin');
        const feedback = new Promise(resolve => setTimeout(resolve, CONFIG.TIMERS.WEATHER_REFRESH_FEEDBACK));
        Promise.allSettled([updateWeather(true), feedback]).then(() => {
            svg?.classList.remove('weather-spin');
            refBtn.removeAttribute('aria-disabled');
            refBtn.removeAttribute('aria-busy');
        });
    }
}

/** @type {ReturnType<typeof setInterval> | null} */
let weatherIntervalTimer = null;

function stopWeatherInterval() {
    if (weatherIntervalTimer !== null) {
        clearInterval(weatherIntervalTimer);
        weatherIntervalTimer = null;
    }
}

export function initWeather() {
    if (!popoverEventsBound && dom.weatherPopover) {
        dom.weatherPopover.addEventListener('click', handleWeatherPopoverClick);
        dom.weatherWidget?.addEventListener('focusout', e => {
            if (!OverlayStack.has('weatherPopover')) return;
            const next = e.relatedTarget;
            if (next instanceof Node && !dom.weatherWidget?.contains(next)) {
                closeWeatherPopover();
            }
        });
        popoverEventsBound = true;
    }

    updateWeather(false, true).catch(() => {});
    stopWeatherInterval();
    weatherIntervalTimer = setInterval(() => updateWeather(false).catch(() => {}), CONFIG.WEATHER.CACHE_TTL);
}
