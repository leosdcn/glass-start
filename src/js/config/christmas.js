export const CHRISTMAS = Object.freeze({
    // 飘雪对齐冬季假期窗口（12 月 18 日到 1 月 5 日，含首尾共 19 天）。
    SEASON: Object.freeze({ startMonth: 12, startDay: 18, endMonth: 1, endDay: 5 }),
    // 问候只在平安夜、圣诞当天与元旦当天各出现一次。
    GREETINGS: Object.freeze([
        Object.freeze({ startMonth: 12, startDay: 24, endMonth: 12, endDay: 25, key: 'ui.merry.christmas' }),
        Object.freeze({ startMonth: 1, startDay: 1, endMonth: 1, endDay: 1, key: 'ui.happy.new.year' })
    ]),
    GREETING_DURATION_MS: 4000
});

// 横向位置与初始高度（%）、直径与横漂（px）、下落一屏所需秒数。
export const CHRISTMAS_FLAKES = /** @type {const} */ ([
    [5, 8, 3, 9, 58],
    [14, 28, 3, -6, 50],
    [24, 5, 4, 15, 63],
    [11, 54, 3, -11, 69],
    [21, 75, 4, 7, 55],
    [5, 86, 4, 14, 65],
    [35, 34, 3, -12, 60],
    [44, 66, 4, 9, 56],
    [61, 20, 3, 14, 64],
    [65, 91, 4, -10, 57],
    [75, 43, 4, 14, 68],
    [85, 9, 3, -8, 51],
    [91, 31, 4, 13, 59],
    [96, 62, 4, -15, 67],
    [79, 80, 3, 8, 53],
    [90, 94, 4, -11, 61],
    [9, 19, 5, -13, 38],
    [19, 38, 6, 16, 41],
    [7, 61, 7, 11, 31],
    [14, 93, 5, -17, 43],
    [29, 84, 6, 18, 46],
    [38, 12, 5, -14, 39],
    [71, 61, 5, 12, 48],
    [79, 27, 7, -19, 34],
    [94, 14, 6, -16, 40],
    [88, 48, 5, 19, 37],
    [94, 76, 7, -12, 32],
    [84, 87, 6, 15, 44]
]);
