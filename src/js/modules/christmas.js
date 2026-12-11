import { CHRISTMAS, CHRISTMAS_FLAKES } from '../config/christmas.js';
import { dom } from '../state/dom.js';

// #christmas 常驻入口：只强制雪景，不影响问候；reduce 下雪层由 CSS 隐藏。
function isHashChristmas() {
    return typeof location !== 'undefined' && location.hash.toLowerCase() === '#christmas';
}

const { SEASON, GREETING, GREETING_DURATION_MS } = CHRISTMAS;

/**
 * 判断月日是否落在区间内，支持跨年（例如 12/24–1/6）。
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
 * 每个问候日展示一次：跨日不刷新时，24 日和 25 日都能重新问候。
 * @param {HTMLElement} greeting
 * @param {boolean} isGreetingDay
 * @param {string} dateKey
 */
function updateGreeting(greeting, isGreetingDay, dateKey) {
    if (!isGreetingDay) {
        hideGreeting(greeting);
        greetingEndsAt = null;
        greetingDateKey = '';
        return;
    }

    const now = performance.now();
    if (greetingDateKey !== dateKey) {
        greetingDateKey = dateKey;
        const duration = GREETING_DURATION_MS;
        greetingEndsAt = now + duration;
        greeting.style.setProperty('--christmas-greeting-duration', `${duration}ms`);
        greeting.hidden = false;
        if (greetingTimer !== null) clearTimeout(greetingTimer);
        greetingTimer = setTimeout(() => {
            greeting.hidden = true;
            greetingTimer = null;
        }, duration);
        return;
    }

    if (greetingEndsAt !== null && now >= greetingEndsAt) {
        hideGreeting(greeting);
    }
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
            for (const [x, y, size, drift, duration, desktopPhase] of CHRISTMAS_FLAKES) {
                const flake = document.createElement('span');
                flake.className = 'christmas-flake';
                flake.dataset.size = String(size);
                flake.style.setProperty('--flake-x', `${x}%`);
                flake.style.setProperty('--flake-y', `${y}%`);
                flake.style.setProperty('--flake-size', `${size}px`);
                flake.style.setProperty('--flake-drift', `${drift}px`);
                flake.style.setProperty('--flake-duration', `${duration}s`);
                flake.style.setProperty('--flake-delay', `${-duration * y / 100}s`);
                if (desktopPhase !== undefined) {
                    flake.style.setProperty('--flake-desktop-delay', `${-duration * desktopPhase / 100}s`);
                }
                flakes.append(flake);
            }
            christmasSnow.append(flakes);
        } else if (!showSnow && christmasSnow.childElementCount) {
            christmasSnow.replaceChildren();
        }
        christmasSnow.toggleAttribute('hidden', !showSnow);
    }
    const isGreetingDay = inMonthDayRange(month, day,
        GREETING.startMonth, GREETING.startDay, GREETING.endMonth, GREETING.endDay);
    const dateKey = `${date.getFullYear()}-${month}-${day}`;
    if (christmasGreeting) updateGreeting(christmasGreeting, isGreetingDay, dateKey);
}

if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', () => updateChristmas(new Date()));
}
