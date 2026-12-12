/**
 * ==============================================================================
 * Glass Start — 全局 TypeScript 纯类型声明文件 (src/js/types.d.ts)
 * ==============================================================================
 * 仅用于编辑器与 `npm run typecheck` 的静态类型检查，不引入运行时依赖。
 * 声明通过 JSDoc 引用；配合 `tsconfig.json` 的 `checkJs: true` 与 `strict: true` 检查 `src/js/` 模块。
 */

/** 书签条目结构定义 */
export interface BookmarkItem {
    name: string;
    url: string;
    icon: string;
    desc?: string;
    /** 缺省字段继承目录，保留空简介作为显式覆盖。 */
    overrides?: CustomMetaItem;
}

/** 设置弹窗中的书签草稿，包含排序标识与原始 URL */
export interface DraftBookmarkItem extends BookmarkItem {
    id: string;
    origUrl: string;
    overrides: CustomMetaItem;
}

/** 分类目录结构定义 */
export interface BookmarkCategory {
    readonly id?: string;
    readonly name: string;
    readonly icon: string;
    readonly bookmarks: readonly Readonly<BookmarkItem>[];
}

/** 目录共用索引条目 */
export interface CategoryCatalogEntry {
    bm: BookmarkItem;
    normUrl: string;
    defaultCat: string;
}

/** 附带排序书签列表的分类结构 */
export interface SortedBookmarkCategory extends BookmarkCategory {
    sortedBookmarks: BookmarkItem[];
}

/** 目录共用索引数据视图 */
export interface CategoryCatalog {
    byUrl: Map<string, BookmarkItem>;
    searchCategories: Map<string, string>;
    entries: CategoryCatalogEntry[];
    sorted: SortedBookmarkCategory[];
}

/** 用户自定义书签元数据结构 */
export interface CustomMetaItem {
    name?: string;
    desc?: string;
    icon?: string;
}

/** 运行时核心数据集 */
export interface PageData {
    bookmarks: BookmarkItem[];
    categories: readonly BookmarkCategory[];
}

/** 运行时状态；由调用方显式更新并触发渲染。按语义划分为偏好、路由、UI 控制与壁纸运行时。 */
export interface AppState {
    /* --- 用户偏好 (User Preferences) --- */
    /** 当前激活的搜索引擎 key，对应 engines 对象的键名 */
    engine: string;

    /* --- 路由与可见视图 (Routing & Views) --- */
    /** 当前可见屏：'start'（起始页）或 'nav'（导航页） */
    currentSection: 'start' | 'nav';

    /* --- UI 交互与弹窗 (UI Controls) --- */
    /** 是否已有打开中或可见的设置会话 */
    readonly editOpen: boolean;

    /* --- 壁纸运行时 (Wallpaper Runtime) --- */
    /** 当前壁纸在 backgrounds 数组中的索引 */
    bg: number;
    /** 当前生效的自定义壁纸 DataURL 或 URL */
    customWallpaper: string | null;
}

export interface WallpaperSelectionTask {
    mode: 'draft' | 'live';
    url: string | null;
    promise: Promise<boolean>;
    cancel?: () => void;
    retryImage?: HTMLImageElement;
    pause?: { done: Promise<void>; resume: () => void };
}

/** 设置会话阶段与草稿 */
export interface ModalState {
    phase: 'closed' | 'opening' | 'editing' | 'preparing-save' | 'committing';
    draftWallpaper: string | null;
    wallpaperSelection: WallpaperSelectionTask | null;
    draftMaskOpacity: number | null;
    draftBookmarks: DraftBookmarkItem[];
    bookmarksChanged: boolean;
    draftLanguage: string;
    draftTransitionMode: string;
}

/** 壁纸深浅主题契约 */
export interface WallpaperTheme {
    color: string;
    isLight: boolean;
    themeColor?: string;
}

/** OverlayStack 栈内单层元素 */
export interface OverlayItem {
    id: string;
    close: () => void;
    trigger?: Element | null;
    panel?: HTMLElement;
}

/** 多层弹窗层叠栈管理器 */
export interface IOverlayStack {
    stack: OverlayItem[];
    push(id: string, closeFn: () => void, trigger?: Element | null, panel?: HTMLElement): boolean;
    pop(id?: string): OverlayItem | null;
    closeOutsidePanels(target: Node): void;
    topModal(): HTMLElement | null;
    top(): OverlayItem | null;
    has(id: string): boolean;
    isEmpty(): boolean;
}

/** 高频 DOM 节点缓存池映射 */
export interface DOMCache {
    clock: HTMLElement | null;
    date: HTMLElement | null;
    christmasSnow: HTMLElement | null;
    christmasGreeting: HTMLElement | null;
    searchInput: HTMLInputElement | null;
    searchClearBtn: HTMLButtonElement | null;
    imageSearchInput: HTMLInputElement | null;
    imageSearchStatus: HTMLElement | null;
    lensUploadFrame: HTMLIFrameElement | null;
    imageSearchBtn: HTMLButtonElement | null;
    engineBtn: HTMLButtonElement | null;
    engineIcon: HTMLElement | null;
    engineName: HTMLElement | null;
    dropdownMenu: HTMLElement | null;
    suggestionMenu: HTMLElement | null;
    bookmarks: HTMLElement | null;
    sidebar: HTMLElement | null;
    sidebarList: HTMLElement | null;
    navCategories: HTMLElement | null;
    navContent: HTMLElement | null;
    editList: HTMLElement | null;
    editBookmarksBtn: HTMLButtonElement | null;
    addBookmarkBtn: HTMLButtonElement | null;
    saveEditBtn: HTMLButtonElement | null;
    languageBtn: HTMLButtonElement | null;
    languageList: HTMLElement | null;
    doneLanguageBtn: HTMLButtonElement | null;
    cancelLanguageBtn: HTMLButtonElement | null;
    cancelEditBtn: HTMLButtonElement | null;
    resetEditBtn: HTMLButtonElement | null;
    togglePickerBtn: HTMLButtonElement | null;
    pickerContent: HTMLElement | null;
    pickerCount: HTMLElement | null;
    donePickerBtn: HTMLButtonElement | null;
    exportJsonBtn: HTMLButtonElement | null;
    importJsonInput: HTMLInputElement | null;
    uploadBgBtn: HTMLButtonElement | null;
    urlBgBtn: HTMLButtonElement | null;
    urlBgBtnGroup: HTMLElement | null;
    urlBgInputRow: HTMLElement | null;
    urlBgInput: HTMLInputElement | null;
    urlBgConfirmBtn: HTMLButtonElement | null;
    urlBgCancelBtn: HTMLButtonElement | null;
    resetBgBtn: HTMLButtonElement | null;
    uploadBgInput: HTMLInputElement | null;
    wallpaperStatus: HTMLElement | null;
    wallpaperError: HTMLElement | null;
    bookmarkCountBadge: HTMLElement | null;
    jsonDropzone: HTMLElement | null;
    maskOpacityInput: HTMLInputElement | null;
    maskOpacityVal: HTMLElement | null;
    clearCacheBtn: HTMLButtonElement | null;
    bgLayer: HTMLElement | null;
    bgLayerNext: HTMLElement | null;
    bgOverlay: HTMLElement | null;
    startSection: HTMLElement | null;
    startContent: HTMLElement | null;
    navSection: HTMLElement | null;
    scrollDownHint: HTMLButtonElement | null;
    navHint: HTMLButtonElement | null;
    presetWallpaperGrid: HTMLElement | null;
    settingsTransitionGrid: HTMLElement | null;
    shortcutModal: HTMLDialogElement | null;
    shortcutModalList: HTMLElement | null;
    doneShortcutBtn: HTMLButtonElement | null;
    openShortcutFromSettingsBtn: HTMLButtonElement | null;
    openCreditsFromSettingsBtn: HTMLButtonElement | null;
    weatherWidget: HTMLElement | null;
    weatherBtn: HTMLButtonElement | null;
    weatherIcon: HTMLElement | null;
    weatherTemp: HTMLElement | null;
    weatherCity: HTMLElement | null;
    weatherPopover: HTMLElement | null;
    creditsModal: HTMLDialogElement | null;
    creditsList: HTMLElement | null;
    doneCreditsBtn: HTMLButtonElement | null;
    confirmModal: HTMLDialogElement | null;
    confirmTitle: HTMLElement | null;
    confirmMsg: HTMLElement | null;
    confirmCancelBtn: HTMLButtonElement | null;
    confirmOkBtn: HTMLButtonElement | null;
    updateNotice: HTMLElement | null;
    updateNoticeText: HTMLElement | null;
    updateReloadBtn: HTMLButtonElement | null;
    editModal: HTMLDialogElement | null;
    bookmarkPicker: HTMLDialogElement | null;
    languageModal: HTMLDialogElement | null;
    tabBookmarks: HTMLElement | null;
    tabAppearance: HTMLElement | null;
    tabData: HTMLElement | null;
}

export type TranslationMessage = string | Record<string, string>;

declare global {
    /** 应用脚本与 CSP 使用同一轮构建读取的上传配置。 */
    const __GLASS_IMAGE_SEARCH_UPLOADS__: typeof import('./config/image-search-uploads.json');
    /** 构建期注入的 SW 更新等待超时（ms），测试可覆盖。 */
    const __GLASS_SW_UPDATE_TIMEOUT__: number | undefined;

    interface Navigator {
        readonly userAgentData?: { readonly platform: string };
        readonly connection?: { readonly saveData?: boolean; readonly effectiveType?: string };
    }
    interface Window {
        __imageAssetUrl?: (url: string) => string;
        __GLASS_I18N__?: {
            locale: string;
            messages: Record<string, Record<string, TranslationMessage>>;
            catalogs?: Record<string, { defaultBookmarks?: string[]; categories?: Record<string, string>; bookmarks: Record<string, {name?: string; desc?: string; url?: string; legacyUrl?: string}> }>;
            t: (key: string, params?: Record<string, string | number>) => string;
            applyTranslations: (root?: ParentNode) => void;
            formatDate: (date: Date, options?: Intl.DateTimeFormatOptions) => string;
            pendingTimer?: ReturnType<typeof setTimeout>;
        };
        /** 仅测试适配层挂载，生产页面不提供。 */
        state?: AppState;
        __ENGINE_SVGS__?: Record<string, string>;
        __PRE_ENGINE__?: { key: string; name: string; url: string };
        __INITIAL_THEME__?: { color: string; isLight: boolean; themeColor?: string };
        __GLASS_BUILD_HTML__?: string;
        __GLASS_BUILD_APP__?: string;
        __GLASS_TEST__?: boolean;
        /** 构建时替换，扩展包不包含 JSONP 请求分支。 */
        __GLASS_EXTENSION__?: boolean;
        resetActiveTiltCard?: () => void;
    }
}

/** 搜索算法只接收候选模型和配置，不依赖页面状态。 */
export interface FuzzyOptions {
    MIN_QUERY_LEN: number;
    MAX_QUERY_LEN: number;
    SHORT_QUERY_LEN: number;
    MAX_DIST_SHORT: number;
    MAX_DIST_LONG: number;
}
export interface SearchOptions {
    MAX_LOCAL_ITEMS: number;
    FUZZY: FuzzyOptions;
    TIERS: Record<string, number>;
}
export interface SearchCandidateItem {
    bm: BookmarkItem;
    normUrl: string;
    defaultCat: string;
    nameLower?: string;
    nameTokens?: string[];
    alternateNamesLower?: string[];
    alternateNameTokens?: string[][];
    descLower?: string;
    urlLower?: string;
    cleanUrl?: string;
    otherTokens?: string[];
}
export interface SearchCandidateModel {
    candidates: SearchCandidateItem[];
    urlToCategoryMap: Map<string, string>;
}
export interface WeatherLocation {
    language?: string;
    lat: number;
    lon: number;
    name?: string;
    fullName?: string;
    isAuto?: boolean;
    isFallback?: boolean;
    timestamp?: number;
}
export interface GeocodingResultItem {
    name?: string;
    latitude: number;
    longitude: number;
    country?: string;
    admin1?: string;
    admin2?: string;
}
export interface WeatherCurrent {
    temp?: number;
    apparent?: number;
    weatherCode?: number;
    weatherText?: string;
    icon?: string;
    humidity?: number;
    windSpeed?: number;
    precipitation?: number;
    pop?: number;
    sunriseToday?: string;
    sunsetToday?: string;
    sunriseTomorrow?: string;
}
export interface WeatherDailyItem {
    weatherCode?: number;
    date?: string;
    label?: string;
    icon?: string;
    text?: string;
    tempMax?: number;
    tempMin?: number;
    pop?: number;
    sunrise?: string;
    sunset?: string;
}
export interface WeatherData {
    timezone?: string;
    current: WeatherCurrent;
    daily?: WeatherDailyItem[];
    location?: WeatherLocation;
    timestamp?: number;
}
export interface ForecastOptions {
    FORECAST_FETCH_DAYS: number;
}

export interface SuggestionBookmarkItem {
    type: 'bookmark';
    text: string;
    url: string;
}
export interface SuggestionQueryItem {
    type: 'query';
    text: string;
}
export type SuggestionItem = SuggestionBookmarkItem | SuggestionQueryItem;

export interface BookmarkSuggestion {
    type?: 'bookmark';
    name: string;
    url: string;
    icon?: string;
    desc?: string;
    category?: string;
}
