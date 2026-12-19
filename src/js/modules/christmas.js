import { CHRISTMAS, CHRISTMAS_FLAKES } from '../config/christmas.js';
import { t } from '../core/i18n.js';
import { storageGet, storageSet } from '../utils/storage.js';
import { dom } from '../state/dom.js';

// #christmas 常驻入口：只强制雪景，不影响问候；reduce 下雪层由 CSS 隐藏。
function isHashChristmas() {
    return typeof location !== 'undefined' && location.hash.toLowerCase() === '#christmas';
}

const { SEASON, GREETINGS, GREETING_STORAGE_KEY, GREETING_DURATION_MS } = CHRISTMAS;

/**
 * 判断月日是否落在区间内，含首尾，支持跨年。
 * @param {number} month
 * @param {number} day
 * @param {number} startMonth
 * @param {number} startDay
 * @param {number} endMonth
 * @param {number} endDay
 * @returns {boolean}
 */
function inMonthDayRange(month, day, startMonth, startDay, endMonth, endDay) {
    const value = month * 100 + day;
    const start = startMonth * 100 + startDay;
    const end = endMonth * 100 + endDay;
    return start <= end ? value >= start && value <= end : value >= start || value <= end;
}

/** @type {number | null} */
let greetingEndsAt = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let greetingTimer = null;
/** @type {string} */
let greetingDateKey = '';

/** @param {HTMLElement} greeting */
function hideGreeting(greeting) {
    greeting.hidden = true;
    if (greetingTimer !== null) {
        clearTimeout(greetingTimer);
        greetingTimer = null;
    }
}

/**
 * 每个问候日展示一次：跨日不刷新时，24 日、25 日与元旦都能重新问候。
 * @param {HTMLElement} greeting
 * @param {string | null} greetingKey
 * @param {string} dateKey
 */
function updateGreeting(greeting, greetingKey, dateKey) {
    if (!greetingKey) {
        hideGreeting(greeting);
        greetingEndsAt = null;
        greetingDateKey = '';
        return;
    }

    const now = performance.now();
    if (greetingEndsAt !== null && now >= greetingEndsAt) {
        hideGreeting(greeting);
    }
    const canShow = () => greetingDateKey !== dateKey && !document.hidden && document.documentElement.dataset.screen === 'start';
    if (!canShow()) return;

    // 多个标签页同时打开时，在同一把锁内检查并记录。存储不可用时仍保留页内去重。
    const showOnce = () => {
        if (!canShow() || localDateKey(new Date()) !== dateKey) return;
        greetingDateKey = dateKey;
        if (storageGet(GREETING_STORAGE_KEY) === dateKey) return;
        storageSet(GREETING_STORAGE_KEY, dateKey);
        greeting.dataset.i18n = greetingKey;
        greeting.textContent = t(greetingKey);
        const duration = GREETING_DURATION_MS;
        greetingEndsAt = performance.now() + duration;
        greeting.style.setProperty('--christmas-greeting-duration', `${duration}ms`);
        greeting.hidden = false;
        if (greetingTimer !== null) clearTimeout(greetingTimer);
        greetingTimer = setTimeout(() => {
            greeting.hidden = true;
            greetingTimer = null;
        }, duration);
    };
    if (navigator.locks) void navigator.locks.request(GREETING_STORAGE_KEY, showOnce).catch(showOnce);
    else showOnce();
}

/** @param {Date} date */
function localDateKey(date) {
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** @param {Date} date */
export function updateChristmas(date) {
    const { christmasSnow, christmasGreeting } = dom;
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const forceSnow = isHashChristmas();
    const showSnow = forceSnow || inMonthDayRange(month, day,
        SEASON.startMonth, SEASON.startDay, SEASON.endMonth, SEASON.endDay);
    if (christmasSnow) {
        if (showSnow && !christmasSnow.childElementCount) {
            const flakes = document.createDocumentFragment();
            for (const [index, [x, y, size, drift, duration]] of CHRISTMAS_FLAKES.entries()) {
                const flake = document.createElement('span');
                flake.className = 'christmas-flake';
                if (index >= CHRISTMAS.MOBILE_FLAKE_COUNT) flake.classList.add('wide-only');
                flake.style.setProperty('--flake-alpha', String(CHRISTMAS.FLAKE_ALPHA[size]));
                flake.style.setProperty('--flake-x', `${x}%`);
                flake.style.setProperty('--flake-size', `${size}px`);
                flake.style.setProperty('--flake-drift', `${drift}px`);
                flake.style.setProperty('--flake-duration', `${duration}s`);
                flake.style.setProperty('--flake-delay', `${-duration * y / 100}s`);
                flakes.append(flake);
            }
            christmasSnow.append(flakes);
        } else if (!showSnow && christmasSnow.childElementCount) {
            christmasSnow.replaceChildren();
        }
        christmasSnow.toggleAttribute('hidden', !showSnow);
    }
    const greetingEntry = GREETINGS.find(({ startMonth, startDay, endMonth, endDay }) =>
        inMonthDayRange(month, day, startMonth, startDay, endMonth, endDay));
    if (christmasGreeting) updateGreeting(christmasGreeting, greetingEntry?.key ?? null, localDateKey(date));
}

if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', () => updateChristmas(new Date()));
}
