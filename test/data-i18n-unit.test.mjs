import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import vm from 'node:vm';
const scope = vm.createContext({ module: { exports: {} }, Intl, URL });
const bundled = await build({
    stdin: {
        contents: `
            export { resolveLocale, t, formatDate } from './src/js/core/i18n.js';
            export { forecastLabel, weatherDescription } from './src/js/utils/weather-view.js';
            export { localizeBookmarkUrl, canonicalBookmarkUrl } from './src/js/utils/bookmark-model.js';
            export { localizeCategories } from './src/js/utils/category-catalog.js';
        `,
        resolveDir: process.cwd()
    },
    bundle: true, write: false, format: 'cjs', platform: 'node'
});
vm.runInContext(bundled.outputFiles[0].text, scope);
const { resolveLocale, t, formatDate, forecastLabel, localizeCategories, localizeBookmarkUrl, canonicalBookmarkUrl } = scope.module.exports;

const messages = Object.fromEntries(['zh-CN', 'en'].map(locale =>
    [locale, JSON.parse(readFileSync(new URL(`../src/js/config/locales/${locale}.json`, import.meta.url), 'utf8'))]));

test('explicit language, browser priority, Chinese variants and invalid preferences', () => {
    assert.equal(resolveLocale('en', ['zh-CN']), 'en');
    assert.equal(resolveLocale('auto', ['fr-FR', 'zh-Hant-TW', 'en']), 'zh-CN');
    assert.equal(resolveLocale('auto', ['en-GB', 'zh-CN']), 'en');
    assert.equal(resolveLocale(null, ['fr-FR']), 'en');
    assert.equal(resolveLocale({}, []), 'en');
    assert.equal(resolveLocale('de', ['zh-SG']), 'zh-CN');
});

test('singular/plural, one-pass parameters and fallback', () => {
    let pluralRulesCreated = 0;
    scope.Intl = {
        ...Intl, DateTimeFormat: Intl.DateTimeFormat,
        PluralRules: class extends Intl.PluralRules {
            constructor(locale) { super(locale); pluralRulesCreated++; }
        }
    };
    scope.window = { __GLASS_I18N__: { locale: 'en', messages } };
    try {
        assert.equal(t('bookmark.count', { count: 1 }), '1 bookmark added');
        assert.equal(t('bookmark.count', { count: 3 }), '3 bookmarks added');
        assert.equal(t('bookmark.importConfirm', { count: 1 }), 'Replace your current bookmark draft with 1 bookmark? Click Done to save it.');
        assert.equal(t('bookmark.importConfirm', { count: 3 }), 'Replace your current bookmark draft with 3 bookmarks? Click Done to save them.');
        assert.equal(pluralRulesCreated, 1, '同一语言的多条复数消息复用规则');
        assert.equal(t('bookmark.addLabel', { name: '{count}<img>' }), 'Add quick bookmark: {count}<img>');
        assert.equal(t('unknown.key'), 'unknown.key');
        scope.window.__GLASS_I18N__.locale = 'missing';
        assert.equal(t('language.label'), 'Language');
        scope.window.__GLASS_I18N__.locale = 'en';
        assert.equal(forecastLabel('2026-10-28', 2), 'Wed');
        assert.equal(forecastLabel('bad date', 2), '');
        for (const invalid of ['2026-02-30','2026-13-01','2026-00-10']) {
            assert.equal(forecastLabel(invalid, 2), '');
        }
        assert.equal(forecastLabel('2028-02-29', 2), 'Tue');
    } finally {
        scope.Intl = Intl;
        delete scope.window;
    }
});

test('Chinese date separates weekday while English and forecast labels keep native formatting', () => {
    scope.window = { __GLASS_I18N__: { locale: 'zh-CN', messages } };
    try {
        const date = new Date(2026, 9, 30);
        assert.equal(formatDate(date), '10月30日 星期五');
        assert.equal(forecastLabel('2026-10-30', 2), '周五');
        assert.equal(scope.module.exports.weatherDescription(67), '强冻雨');
        assert.equal(scope.module.exports.weatherDescription(96), '雷暴伴小冰雹');
        assert.equal(scope.module.exports.weatherDescription(97), '强雷暴');
        assert.equal(scope.module.exports.weatherDescription(99), '雷暴伴大冰雹');
        scope.window.__GLASS_I18N__.locale = 'en';
        assert.equal(scope.module.exports.weatherDescription(96), 'Thunderstorm with slight hail');
        assert.equal(scope.module.exports.weatherDescription(99), 'Thunderstorm with heavy hail');
        assert.equal(formatDate(date), new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', weekday: 'long' }).format(date));
    } finally { delete scope.window; }
});

test('calendar formatters are reused across days and follow system time zone changes', () => {
    const savedZone = process.env.TZ;
    const locale = 'en-GB';
    let created = 0;
    scope.Intl = {
        DateTimeFormat: class extends Intl.DateTimeFormat {
            constructor(...args) { super(...args); created++; }
        }
    };
    scope.window = { __GLASS_I18N__: { locale, messages } };
    const date = new Date('2026-10-30T00:30:00Z');
    const native = () => new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday: 'long' }).format(date);
    try {
        process.env.TZ = 'UTC';
        const before = formatDate(date);
        assert.equal(before, native());
        assert.equal(forecastLabel('2026-10-30', 2), 'Fri');
        process.env.TZ = 'America/Los_Angeles';
        assert.equal(formatDate(date), native());
        assert.notEqual(formatDate(date), before);
        assert.equal(forecastLabel('2026-10-31', 2), 'Sat');
        assert.equal(created, 2);
    } finally {
        if (savedZone === undefined) delete process.env.TZ;
        else process.env.TZ = savedZone;
        scope.Intl = Intl;
        delete scope.window;
    }
});

test('catalog translation uses stable identity without mutating original defaults', () => {
    const categories = [{ id: 'ai', name: '人工智能', icon: '', bookmarks: [{ name: '名字', url: 'https://example.test', icon: '', desc: '简介' }] }];
    scope.window = { __GLASS_I18N__: { locale: 'en', messages,
        catalogs: { en: { categories: { ai: 'Artificial intelligence' }, bookmarks: { 'https://example.test': { name: 'Name', desc: 'Description', url: 'https://example.test/en', legacyUrl: 'https://example.test/old-en' } } },
            'zh-CN': { bookmarks: { 'https://example.test': { url: 'https://example.test/zh' },
                'https://auto.test': { legacyUrl: 'https://auto.test/zh' } } } } } };
    try {
        const localized = localizeCategories(categories);
        assert.equal(localized[0].bookmarks[0].name, 'Name');
        assert.equal(localizeBookmarkUrl('https://example.test'), 'https://example.test/en');
        assert.equal(localized[0].bookmarks[0].url, 'https://example.test');
        assert.equal(categories[0].bookmarks[0].url, 'https://example.test');
        assert.equal(localizeBookmarkUrl('https://custom.test'), 'https://custom.test');
        scope.window.__GLASS_I18N__.locale = 'zh-CN';
        assert.equal(localizeBookmarkUrl('https://example.test'), 'https://example.test/zh');
        assert.equal(canonicalBookmarkUrl('https://example.test/en'), 'https://example.test');
        assert.equal(canonicalBookmarkUrl('https://example.test/old-en'), 'https://example.test');
        assert.equal(canonicalBookmarkUrl('https://example.test/zh'), 'https://example.test');
        assert.equal(canonicalBookmarkUrl('https://EXAMPLE.TEST:443/zh'), 'https://example.test');
        assert.equal(canonicalBookmarkUrl('https://custom.test'), 'https://custom.test');
        assert.equal(canonicalBookmarkUrl('https://auto.test/zh'), 'https://auto.test');
        assert.equal(localizeBookmarkUrl('https://auto.test/zh'), 'https://auto.test');
        scope.window.__GLASS_I18N__.locale = 'en';
        assert.equal(localizeBookmarkUrl('https://example.test/zh'), 'https://example.test/en');
        assert.equal(localizeBookmarkUrl('https://auto.test/zh'), 'https://auto.test');
        assert.equal(categories[0].bookmarks[0].name, '名字');
        assert.equal(categories[0].name, '人工智能');
    } finally { delete scope.window; }
});
