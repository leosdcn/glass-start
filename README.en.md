<p align="center">
  <img src="./public/icons/app/logo.svg" width="84" height="84" alt="Glass Start logo">
</p>

<h1 align="center">Glass Start — A Clear Start</h1>

<p align="center">
  A clean, minimal browser start page with a frosted glass design, available as a website and a Chrome new tab extension.
</p>

<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/Language-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-blue?style=flat&logo=googletranslate&logoColor=white" alt="Chinese Documentation"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GPL v3"></a>
  <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?logo=tailwindcss&logoColor=white" alt="Tailwind CSS"></a>
  <a href="#features"><img src="https://img.shields.io/badge/Runtime-No_Dependencies-success.svg" alt="Runtime: No Dependencies"></a>
  <a href="#features"><img src="https://img.shields.io/badge/PWA-Offline--Capable-orange.svg" alt="PWA: Offline-Capable"></a>
</p>

<p align="center">
  <a href="https://goldcoast.dpdns.org/" target="_blank" rel="noopener noreferrer"><strong>⚡ Cloudflare demo</strong></a>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="https://leosdcn.github.io/glass-start/" target="_blank" rel="noopener noreferrer"><strong>🌐 GitHub demo</strong></a>
</p>

<p align="center">
  <img src="./docs/assets/preview-start-en.webp" alt="Glass Start start page preview" width="840">
</p>

<p align="center">
  <img src="./docs/assets/preview-nav-en.webp" alt="Glass Start bookmark categories preview" width="840">
</p>

---

## Contents

- [Features](#features)
- [Getting started and deployment](#getting-started-and-deployment)
- [Chrome new tab extension](#chrome-new-tab-extension)
- [User guide and customization](#user-guide-and-customization)
- [Development and contributing](#development-and-contributing)
- [Technical documentation](#technical-documentation)
- [License and notices](#license-and-notices)

---

## Features

- 🧩 **Chrome new tab extension**: use Glass Start as your new tab page. Code, icons and preset wallpapers are bundled locally. Install it by [loading the unpacked extension](#chrome-new-tab-extension).
- 🪐 **Liquid Glass appearance**: highlights, frosted backgrounds and press animations.
- 🎬 **Two connected screens**: a start page for the clock and search, and a second page for categorized bookmarks, with smooth transitions and content that fades near the bottom edge.
- 🕊️ **No distractions**: no embedded ads, promotional links or trending feeds. The project itself does not track user behavior or add analytics instrumentation.
- 🌤️ **Weather and forecasts**: no API key required. Uses IP-based location and place-name lookup, with cached conditions and forecasts for the next few days.
- 🌐 **English and Chinese**: follow your browser language or choose one manually. The interface, weather and built-in bookmark catalog are localized; your custom text is preserved.
- ⚡ **Zero runtime dependencies**: the production page requires no npm runtime libraries. Inline rendering reduces flashes on reload; actual loading speed depends on the device, cache and network.
- 🖼️ **Wallpaper previews and saving**: cycle through preset wallpapers, choose a local image, use an image URL or adjust background dimming. Preview changes in settings and click Done to save; wallpaper shortcuts outside settings save immediately. Local images (up to 10 MB) are stored in IndexedDB without re-encoding.
- 🛡️ **Security measures**: Content Security Policy (CSP), escaped dynamic HTML text and URL protocol filtering with `safeUrl`. Configure the response headers in `public/_headers` as required by your hosting platform.
- 📱 **Offline PWA support on the web**: the Service Worker separates core resources, external icons and same-origin images into three cache categories. Cached resources remain available offline; installation options and support vary by browser.

---

## Getting started and deployment

Glass Start can be built as a Chrome new tab extension or deployed as a static website. Response headers and deployment under a subpath depend on the hosting platform. Building from source requires Node.js 24.x (at least 24.15.0) or version 26 and above, plus npm.

### Chrome new tab extension

**Download and install**: Download the extension ZIP listed in the release notes and follow the installation or update instructions. The ZIP filename gives the packaged version. This guide follows the source version. To use that version, build the extension with the steps below. [Source version](./package.json) · [GitHub Releases](https://github.com/leosdcn/glass-start/releases/latest)

**Build from source**:

```bash
npm ci
npm run build:extension
```

Open `chrome://extensions/` in Chrome, enable **Developer mode**, click **Load unpacked** and select the generated `extension/` folder in the project root. Open a new tab to use Glass Start. If Chrome asks you to confirm the new tab change, choose to keep it.

The extension uses Manifest V3. Code, icons and preset wallpapers are bundled locally. Weather and online search suggestions require a connection, with host permissions limited to Bing and Google suggestion services. It does not read your browser bookmarks, history or webpage content. Custom wallpapers and settings stay in the extension's own local storage; they are not automatically shared with the website or synced across devices. You can import bookmark JSON exported from the website into the extension. This backup does not include wallpapers or preferences.

The extension opens offline using its bundled resources. It does not register the website's Service Worker or show website update notices. **Reload page** in settings refreshes the current page and keeps saved bookmarks, wallpapers and settings. Remote wallpapers, weather and online suggestions still depend on network availability.

After updating the source, run `npm run build:extension` again, click **Reload** on the extensions page and open a new tab. Keeping the folder path unchanged and reloading the extension preserves local data; removing the extension deletes its storage. `npm run build` still generates only the web build in `dist/`; the two builds do not overwrite each other. Extension packages are currently distributed through GitHub Releases only, not the Chrome Web Store.

To run the extension regression test, use `npm test -- infra-chrome-extension`. It loads the extension through CDP in a separate temporary profile and requires a recent Chrome version supporting `Extensions.loadUnpacked`. It covers new tab replacement, initial background color and theme restoration, suggestions for all three engines, saved settings and offline reloads. Suggestion responses use fixtures and do not verify live third-party services.

### Automatic deployment with Cloudflare Pages

1. Fork this project or upload it to your GitHub repository.
2. Create a Pages project in the [Cloudflare dashboard](https://dash.cloudflare.com/) and connect your Git repository. Refer to the [official static site guide](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/) for the current setup flow.
3. Select the repository and configure:
   - **Framework preset**: `None`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
   - **Environment variable**: `NODE_VERSION=24`, following the 24.x maintenance branch; the resolved version must be at least 24.15.0. See the [build environment documentation](https://developers.cloudflare.com/pages/configuration/build-image/).
4. Save and deploy. Subsequent pushes to the configured production branch trigger updates. Use your actual production branch; it need not be `main`.

For production builds, set `GLASS_PREVIOUS_DEPLOY_URL` to the live site URL and run `npm run build:deploy` to include the script referenced by the live HTML in the next deployment.

### Cloudflare Workers static assets

You can also host the same build with [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/). Run `npm run build`, sign in to Wrangler and run `npx wrangler deploy` from the repository root. The included [wrangler.jsonc](./wrangler.jsonc) sets the Worker name to `glass-start` and serves files from `dist`. Check the target account and name before deploying. For the Pages setup above, configure the build and output directory in the dashboard.

### Vercel, Netlify and GitHub Pages

- **Vercel / Netlify**: Import the Git repository, select a Node.js version supported by `package.json`, and install the development dependencies. Set the build command to `npm run build` and the output directory to `dist`. Configure response headers using the platform's supported format.
- **GitHub Pages**: the repository includes a [CI and deployment workflow](./.github/workflows/ci.yml). Enable Actions for your repository and select GitHub Actions under **Settings → Pages**. Routine pushes and pull requests run lint, typecheck, unit tests, security and module boundary checks, build pipeline tests, Chrome smoke tests (page lifecycle, Service Worker upgrades, settings saves, and extension build and runtime), production web build, and W3C validation. Selecting `run_full_tests` on a manual run replaces the smoke tests with the full Chrome suite. A successful push or manual run on `main` publishes the verified `dist/`. The workflow also retains the versioned script referenced by the live HTML. Refer to the [official custom workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) when changing the publishing branch or process. For branch-based publishing, place the output in the publishing branch's root or `/docs`; `/dist` cannot be selected directly.

The response header rules in `public/_headers` require hosting support. GitHub Pages does not apply this file; the page still uses its HTML meta CSP. Meta and HTTP CSP policies apply together: a response header cannot relax a meta policy. Meta CSP also cannot replace header-only directives such as `frame-ancestors`, cache rules or other security headers. Check the actual HTTP response after deployment rather than assuming the presence of `_headers` makes its rules effective.

Web builds generate content-fingerprinted copies of preset wallpapers, thumbnails and bookmark PNGs under `image-builds/`. Upload the entire `dist/` directory when deploying. Platforms that support custom response headers can set `Cache-Control: public, max-age=31536000, immutable` for `/image-builds/*`, adjusting the path prefix for subdirectory deployments. The original `icons/` and `wallpapers/` paths remain for older pages and should still be revalidated. The Service Worker reuses images with matching fingerprints across versions within the same deployment path.

### Local preview and offline use

Install the locked development dependencies and start the preview:

```bash
npm ci
npm run preview
```

`npm run preview` builds the website and starts an HTTP server. Open the address printed in the terminal. The Service Worker can register over HTTPS or on localhost; once resources have been cached, those resources can be used offline. Live weather, online suggestions and external websites still need a connection. Opening `dist/index.html` directly with `file://` does not provide Service Worker caching.

---

## User guide and customization

### 1. Scrolling between screens

- **Wheel / swipe**: scroll down or swipe up on the start page. If its content scrolls, reach the bottom before continuing to the bookmarks page. At the top of the bookmarks page, scroll up or swipe down to return.
- **Return button**: click **Start page** at the top of the bookmarks page.
- **Keyboard**: when no dialog or panel blocks page navigation and you are not editing another input, press `PageDown` / `↓` to open bookmarks. At the top of the bookmarks page, press `PageUp` / `Home` / `↑` to return. When search suggestions are open, arrow keys select suggestions first.

### 2. Search and quick navigation

- **Type to search**: type letters or numbers on the start page; the search field receives focus and your input automatically.
- **Combined suggestions**: search for preset bookmarks by either their Chinese or English catalog name. Matching local bookmarks appear first, followed by search-engine suggestions. Online results depend on service availability, and cached results can appear immediately.
- **Input methods**: during text composition, an open suggestions panel keeps its current contents. The input method handles the arrow keys and Enter. Web suggestions update after you commit the text.
- **Keyboard selection**: use `↑` / `↓` to select a suggestion and `Enter` to open it. Use `←` / `→` to clear the selection and move the caret, then press `Enter` to search for the typed text.
- **Open in a new tab**: press `Cmd + Enter`, `Ctrl + Enter` or `Alt + Enter` to open the selected item or run the search in a new tab.
- **Search engines**: click the icon on the left of the search field to choose Bing, Google or Wikipedia. Without a saved preference, English defaults to Google and Chinese to Bing. Your saved engine choice takes priority over the language default.
- **Search by image**: when the search field is empty, click the camera on the right to choose a file. When the field contains text, the right side shows the clear button. You can also drop an image onto the search box, or paste an image into the search field with `Cmd + V` or `Ctrl + V`. Bing and Google use their own image search services. With Wikipedia selected, the Chinese interface uses Bing and the English interface uses Google Lens.
- **Open links directly**: enter a complete `http://` or `https://` URL, or one starting with `//`, such as `https://example.com`. Entering just `example.com` runs a keyword search. Image URLs go to the current image search engine. If the image check fails or times out, the original URL opens.

### 3. Maintaining default bookmarks

**The shared bookmark catalog and Chinese default quick bookmarks are maintained in the root `bookmarks.json`:**

```json
{
  "bookmarks": [
    {
      "name": "GitHub",
      "url": "https://github.com",
      "icon": "./icons/github.com.png"
    }
  ],
  "categories": [
    {
      "id": "work",
      "name": "办公协作",
      "icon": "./icons/emoji/memo.svg",
      "bookmarks": [
        {
          "name": "GitHub",
          "url": "https://github.com",
          "desc": "代码托管与协作",
          "icon": "./icons/github.com.png"
        }
      ]
    }
  ]
}
```

This is a structural example. Chinese source text is intentional: English names, categories and descriptions are maintained separately in `src/js/config/locales/catalog-en.json`. `bookmarks.json` is the single complete bookmark catalog, with international URLs as shared identifiers. Chinese destination overrides live in `catalog-zh-CN.json`; English overrides live in `catalog-en.json`. An optional `url` field controls only the link opened. Saving, exporting and deduplication use the shared URL. Sites that select their language automatically use the shared URL. A `legacyUrl` field retains retired Chinese destinations only for saved-link compatibility. Old Chinese preset URLs resolve to shared URLs when loaded, preserving custom text and order; the stored keys update on the next save.

- **`bookmarks`**: default quick bookmarks on the Chinese start page, with `name`, `url` and `icon`.
- **`categories`**: categories on the bookmarks page. Each has a stable `id`, a display `name`, an `icon` and a `bookmarks` list. Match category IDs in the English catalog when adding or changing categories.
- **`name`**: use the official Chinese name in the Chinese interface when available and the original name otherwise. Set English display names in `catalog-en.json`.
- **`desc`**: a short subtitle. In `bookmarks.json`, Chinese-only descriptions are limited to 12 characters; descriptions containing Latin letters or numbers are limited to 16 characters. English catalog descriptions are limited to **28 characters, including spaces and punctuation**, enforced by lint. A character limit does not guarantee that text fits every card width.
- **`url`**: use the official HTTPS address, preferably a direct link with no unnecessary redirects.
- **`icon`**: preset bookmarks use same-origin paths such as `./icons/<domain>.png`, loaded from the site or its cache. The sync script fetches icons based on the URL hostname, converts them to square PNGs using `sips` and writes back the local paths. The `icon` field is not a custom download source.
- **English defaults**: `defaultBookmarks` in `src/js/config/locales/catalog-en.json` defines the English start page's URL order. These URLs reuse entries from the shared catalog and must be unique, with the same count as the Chinese defaults. Language defaults apply when no quick bookmark configuration has been saved. Saved bookmark choices are preserved when changing languages; resetting bookmarks restores the current language's defaults.
- **Validation and builds**: after adding bookmarks or changing URLs or icon sources, run `npm run sync:icons`, then `npm run lint`. The sync script reuses valid icons and only fetches missing or damaged ones. For name, description or ordering changes, or bookmark removal, run lint. Validate behavior changes according to [AGENTS.md](./AGENTS.md#验证) (Chinese). `npm run build` bundles bookmark data and local icons into `dist/`.

#### Bookmark selection criteria

Preset bookmarks should serve common everyday needs. Developer tools and popular commercial platforms are not the main focus for new additions. A smaller, useful catalog is preferable to filling every category.

- **Scope**: exclude shopping sites and cloud storage services with poor usability, aggressive upselling or excessive restrictions. Avoid sites dominated by ads, obstructive pop-ups, forced redirects or download prompts.
- **Ease of use**: prefer tools that work immediately, ideally without signing in or downloading software, and require no specialist knowledge.
- **Practical value**: the free offering should solve a complete problem and add a clear use case beyond existing bookmarks. Ads should be limited and should not interrupt the main task.
- **Maintenance**: do not add bookmarks simply to increase the count. Notice recurring needs and consider a tool after it has repeatedly solved a real problem.

Run `npm run sync:icons:refresh` to download all icons again and convert them to square PNGs with macOS `sips`.

### 4. Settings and backups

Click the settings button at the bottom right to edit quick bookmarks, customize appearance and manage data. Categories on the bookmarks page remain defined in `bookmarks.json`.

- **Done / Cancel**: **Done** saves quick bookmarks, wallpaper, background dimming, page transitions and language. **Cancel** discards unsaved drafts, restores the saved wallpaper and invalidates pending wallpaper reads, loads and decoding. Saving is not one atomic transaction across storage items; changes saved before a failure remain effective, while other drafts stay in the panel for retrying. Wallpaper shortcuts outside settings save immediately.
- **Language**: Select **Auto (follow browser)**, **简体中文** or **English** at the top right of settings, then click **Done** to save. The page reloads when the effective interface language changes. The interface, weather and built-in catalog follow the selected language. Custom and imported text stays as entered. On first use, the app follows your browser's language, falling back to English for unsupported languages. The website and extension save their preferences separately, and language changes work offline. Time remains in 24-hour format. Temperature defaults to Celsius and can be switched to Fahrenheit in the weather details. The extension's name on Chrome's management page follows Chrome's language. PWA installation names use the default metadata.
- **Export / Import**: Export includes the current quick bookmark draft and which fields it inherits from the catalog. Importing JSON asks you to replace the draft; click Done to save it. Backups do not contain wallpaper images, appearance settings or search preferences.
  The export uses `{ version, exportDate, bookmarks }` with format version `1.1`. Import also accepts a bookmark array or catalog JSON with `categories[].bookmarks`. For duplicate links, the first valid entry is kept.
- **Offline image cache / Restore defaults**: cache clearing removes this deployment’s offline images and preserves the active app’s core cache, other deployments and the web’s shared icon cache. Clearing the offline image cache reloads the web page. Both this reload and reloading the extension page discard unsaved changes. Confirming Restore defaults removes custom quick bookmarks, wallpapers and preferences. Editing, saving and cancellation are disabled during the reset and restored on completion or failure. Export bookmarks first if you need a backup.

### 5. Keyboard shortcuts

Press `Cmd/Ctrl + /` to open the in-app shortcut panel for the complete list and platform-specific keys.

---

## Development and contributing

This is my first substantial open-source project, and I am still learning and improving it. Issues, suggestions and pull requests are welcome. Please read the [contribution guide](./CONTRIBUTING.en.md) before contributing.

> “Entities should not be multiplied beyond necessity.” Keep changes as small as necessary and avoid overengineering.

`src/index.html` is the shared template for both builds. Use the development server to preview the website and deploy `dist/`. Build the extension and load `extension/` in Chrome; the development server does not rebuild it automatically. Restart the development server after changing build scripts or their helpers. For module responsibilities, state flow and caching, see [ARCHITECTURE.md](./docs/ARCHITECTURE.md) (Chinese).

### Requirements

- Node.js 24.x (at least 24.15.0) or version 26 and above, with npm. The supported range is `^24.15.0 || >=26.0.0`, compatible with Stylelint 18. The test driver uses Node's native `fetch` and `WebSocket`; follow the version requirement in `package.json`. Use `npm ci` to install or restore dependencies.
- Google Chrome for browser regression tests. Set `CHROME_PATH` if needed, for example `CHROME_PATH="/path/to/chrome" npm test`. Chrome is the acceptance baseline; mobile viewports and touch interactions are simulated through Chrome CDP. Testing in Safari or on physical iOS devices is not required for routine development, full tests or releases.
- Downloaded icons are converted with macOS `sips`. Environments without `sips` can still build, host, and test syncing valid PNGs. Without `sips`, the sync tool checks PNG chunk checksums and compressed image data. Image conversion uses `sips`.
- Dependency installation, icon downloads or refreshes, and online W3C validation require a connection. Reusing local icons does not contact external icon services.

Check the active environment with `node --version`; the `engines` declaration does not switch Node automatically, and `start.command` only checks whether the Node command is available. CI uses the Node 24 LTS version pinned in the workflow. The Cloudflare deployment example follows a supported 24.x maintenance version.

### Version maintenance

`package.json` is the single source of the project version. Builds read it for the website version badge and extension manifest. To update the version, replace `<new-version>` with the target version:

```bash
npm version <new-version> --no-git-tag-version --ignore-scripts
```

This synchronizes `package.json` and `package-lock.json` without creating a commit or Git tag or running version hooks. No manual HTML or extension manifest edits are needed. Rebuild to display the new version in the output. Follow [AGENTS.md](./AGENTS.md#验证) for release validation.

### Local development workflow

```bash
# 1. Install development dependencies, including Tailwind CLI, esbuild and TypeScript.
npm ci

# 2. Start the development server: watch and rebuild, with LAN access.
# Refresh the browser manually after changes.
npm run dev

# Local HTTPS uses HTTP/2 with HTTP/1.1 fallback. Provide local certificates (for example, issued by mkcert).
npm run dev:https

# 3. Only after adding bookmarks or changing URLs or icon sources:
npm run sync:icons

# 4. Validate according to the change. Documentation changes need no tests.
# Example for a local behavior change; choose the relevant filename fragment.
npm run lint
npm test -- data-settings-save

# 5. Build when deploying or inspecting the production website.
npm run build

# Extension development: build, reload in Chrome and open a new tab.
npm run build:extension
```

[AGENTS.md](./AGENTS.md#验证) (Chinese) defines the required validation scope. Prefer directly relevant tests for local changes. `npm test -- <filename-fragment> [more fragments]` runs each file matching any fragment once. Each fragment must match at least one file. The runner checks types and builds a test snapshot in a separate session directory when needed. The build is skipped only when all matching tests are on the runner's [standalone unit-test list](./test/support/test-selection.mjs). With no arguments, `npm test` runs the full suite, intended for high-risk changes across modules, releases or explicitly requested full validation.

`test:ui`, `test:data`, `test:infra` and `test:lifecycle` all filter by filename fragment. For example, `npm run test:ui` matches filenames containing `ui`, so it also runs `infra-build-pipeline` and `infra-sw-update-ui`.

CI uses `--include-unit` to include all unit tests in filtered runs and `--publish-dist` to generate the deployment `dist/` alongside the test snapshot. The test server reads the web snapshot and matching test script from the session directory. Extension regression tests build there too. Use `npm run build` to generate the root `dist/` and `npm run build:extension` to generate `extension/` for local installation. Set `CHROME_PROFILE_DIR` to choose the parent directory for Chrome test profiles. Each session cleans up its own subdirectory; use `GLASS_TEST_CONCURRENCY` to customize concurrent test processes (defaults adaptively based on CPU cores, capped at 4, or 1 in CI), and `GLASS_TEST_TIMEOUT` to adjust the per-test timeout fuse (defaults to 60000ms locally and 120000ms in CI).

When upgrading development tools, update both `package.json` and `package-lock.json`. `npm ci` reproduces the locked versions; a `^` range permits updates but does not make each `npm ci` upgrade packages automatically. Keep Tailwind and its CLI on the same version. These development dependencies can affect the generated CSS, so rebuild and verify affected website and extension layouts after upgrading them. For Stylelint upgrades, check rule migrations and the corresponding validation regressions.

Before a release, run `npm run build` and then `npm run test:w3c` to check the newly generated `dist/`. This uses Nu to check HTML and Stylelint to check embedded CSS. By default it uses the public W3C service; run `W3C_VALIDATOR_URL='http://127.0.0.1:8888/?out=json' npm run test:w3c` to use a running local Nu instance. CI validates each build against a pinned local Nu image.

The request supplies the page's canonical URL as `Content-Location` to avoid false same-origin CSP warnings. Override the document address with `W3C_DOCUMENT_URL=https://example.com/start/ npm run test:w3c`; the submitted document is still the local build. Real errors exit with code 1, while service or tool failures exit with code 2. This check does not replace browser testing or verification of deployed response headers.

`npm run typecheck` covers the page, Service Worker, tooling scripts and top-level test files. `npm run test:unit` needs neither a build nor Chrome. The architecture index lists test filters by feature. [Type-checking scope](./docs/ARCHITECTURE.md#安全与验证边界) · [Feature index](./docs/ARCHITECTURE.md#按问题定位)

`npm run benchmark` builds and measures frame intervals during initial and repeated screen transitions. By default, it measures the local production build; the page may still make its usual network requests, such as weather updates. See the [transition benchmark guide](./docs/TRANSITION_BENCHMARK.md) (Chinese) for options, metrics and headless-browser limitations.

`npm run lint` uses Acorn to check DOM references and PostCSS to inspect CSS declarations and nesting. It also checks that `!important` is limited to reduced-motion rules and verifies the prefix order for frosted glass properties. These parsers are development tools and are not included in the website output.

`npm run test:icons` uses the standard runner to build the site and run the navigation regression tests, including same-origin icon URLs, decoding, and lazy loading. `npm run lint:fix` applies supported mechanical fixes. Use the [Safari smoke checklist](./docs/SAFARI_SMOKE_CHECKLIST.md) (Chinese) when explicitly requested.

After building, run `node scripts/capture-preview.mjs --lang=en` to regenerate the English README screenshots. Omit `--lang=en` to generate the Chinese screenshots.

> 💡 **macOS launcher**. Run `npm ci` before the first launch, then double-click `start.command` in the project root. It builds the website and opens it in Google Chrome, with the default browser as a fallback. Certificates specified by `SSL_CERT` and `SSL_KEY` take precedence. Automatic mode reuses a certificate that covers the current local and LAN addresses, or uses `mkcert` to issue one and saves it in `.cert/`. If issuance fails, the server uses an existing certificate and marks addresses it does not cover. The server uses HTTP when no certificate is available. Each device accessing the HTTPS preview must trust the issuing root CA. To use a temporary Chrome profile, run `node scripts/server.cjs --isolated --auto-https`. Set `CHROME_PATH` to target a different Chrome app bundle.

---

## Technical documentation

The following technical documents are currently in Chinese:

- [Architecture](./docs/ARCHITECTURE.md): modules, state flow, overlays, caching and page lifecycle.
- [AGENTS.md](./AGENTS.md): change boundaries, implementation constraints and validation by risk.
- [Safari smoke checklist](./docs/SAFARI_SMOKE_CHECKLIST.md): optional Safari/iOS checks, not part of default acceptance or release requirements.
- [Transition benchmarks](./docs/TRANSITION_BENCHMARK.md): initial and repeated production transitions, rAF frame intervals and CPU-throttling methodology.
- [Validation evidence](./docs/ARCHITECTURE.md#目录速查): selected fix, validation and performance records live in `docs/reports/`. Historical results do not replace validation of the current version.

The [Simplified Chinese documentation](./README.md) is the primary maintained version. This English version is a translation. If anything is unclear or inconsistent, the Chinese version takes precedence. Translation corrections are welcome. The project's open-source license is governed by the original [LICENSE](./LICENSE) file.

---

## License and notices

Copyright (C) 2026 leosdcn

Project code is licensed under the [GNU General Public License v3.0](./LICENSE) (GPL-3.0-or-later). Third-party assets retain their respective licenses and rights notices.

Both web and extension builds copy the original root `LICENSE` into the output as `LICENSE.txt` and include [SOURCE.txt](./public/SOURCE.txt), which identifies the copyright, license and source repository. Keep these files when deploying or distributing the extension. If you distribute a modified version, also provide the corresponding source and build instructions.

- **Online demos**: hosted pages are for demonstration and evaluation. They may change, be suspended or be discontinued during development; continuous availability is not promised. Self-host for long-term use.
- **Third-party trademarks and icons**: website names, branding and logos used in preset bookmarks, including those in `public/icons/` and `bookmarks.json`, belong to their respective owners. They are used for personal indexing and identification; this project claims no trademark rights. Inclusion does not imply endorsement, affiliation or sponsorship. The GPL does not grant rights to third-party trademarks.
- **External links**: preset bookmarks and icons identify websites and demonstrate navigation features. External content, privacy policies and services are the responsibility of their operators. Use your own judgment before visiting.
- **Wallpapers**: bundled wallpapers and thumbnails in `public/wallpapers/` are derived from Unsplash images and remain covered by the [Unsplash License](https://unsplash.com/license), not the project's GPL. The license permits commercial and noncommercial use but prohibits selling images without significant modification or compiling them to reproduce a similar or competing service. Refer to the original license for the full terms.
- **Public services**: weather, place search and search suggestions depend on free public services from third parties. Continued availability and accuracy are not guaranteed.
- **Data and privacy**: custom bookmarks and preferences are stored in the current browser's LocalStorage. Uploaded wallpapers are processed in the browser and stored in IndexedDB, not sent to a server. Clearing browser data can delete this information; back up as needed. Search suggestions may send typed queries to the selected search engine. When you search by image, the image data or image URL is sent to Bing or Google Lens. Weather uses IP-location services and sends place names or coordinates to Open-Meteo. Remote wallpapers and third-party icons request resources from their respective services; icon requests may include the target website's domain. Each service's privacy policy governs its processing.
- **Self-hosting**: check third-party asset licenses, API conditions and your hosting platform's data practices. The default free Open-Meteo API is limited to noncommercial use and has request limits. Commercial deployments need an option compatible with its [terms](https://open-meteo.com/en/terms). Weather data is licensed under [CC BY 4.0](https://open-meteo.com/en/licence), including attribution requirements. Data licensing and API access conditions apply separately.
- **Reporting issues**: report broken links, unexpected content or rights concerns through the project's [Issues](https://github.com/leosdcn/glass-start/issues), including the relevant page and a description. Do not post personal information or sensitive materials publicly; request a private contact method through an issue first. The maintainer will investigate and make corrections, remove material or provide clarification as appropriate.

### Third-party icon licenses

| Asset | Used in | Source and license |
| :--- | :--- | :--- |
| Heroicons | Identified interface icons in `src/svg/sprite.svg`; some attributes are adjusted for the interface | [Tailwind Labs / Heroicons](https://github.com/tailwindlabs/heroicons), Copyright (c) Tailwind Labs, Inc.; [full MIT license](./public/licenses/heroicons-MIT.txt) |
| Twemoji | Local emoji SVGs in `public/icons/emoji/`, named for their use in the project | [Twemoji project and contributors](https://github.com/jdecked/twemoji); graphics under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), see the [upstream graphics license](https://github.com/jdecked/twemoji/blob/main/LICENSE-GRAPHICS) |

Heroicons and the version of Tailwind CSS used here share the same copyright notice and MIT license text, included in `public/licenses/heroicons-MIT.txt`. Both builds copy this file to `licenses/heroicons-MIT.txt`; keep it when deploying or distributing the extension. These third-party assets are not relicensed under the project's GPL. The in-app Credits dialog links to their licenses.

### Bundled wallpaper sources

Each wallpaper was checked against its Unsplash photo page, author and original image. These entries correspond to the [wallpaper configuration](./src/js/config/backgrounds.js), full-size AVIF files and `-thumb.avif` thumbnails. Images are resized and compressed as AVIF; display names are project labels rather than original photo titles.

| File | Display name | Photographer | Photo page and original |
| :--- | :--- | :--- | :--- |
| `bg1.avif` | Mountains at dusk | JOHN TOWNER | [Photo page](https://unsplash.com/photos/aerial-photo-of-brown-moutains-JgOeRuGD_Y4) · [Original](https://images.unsplash.com/photo-1477346611705-65d1883cee1e) |
| `bg2.avif` | Valley sunrise | Bailey Zindel | [Photo page](https://unsplash.com/photos/river-in-yosemite-valley-at-low-light-NRQV-hBF10M) · [Original](https://images.unsplash.com/photo-1506744038136-46273834b3fb) |
| `bg3.avif` | Peaks under stars | Benjamin Voros | [Photo page](https://unsplash.com/photos/snow-mountain-under-stars-phIFdC6lA4E) · [Original](https://images.unsplash.com/photo-1519681393784-d120267933ba) |
| `bg4.avif` | Mountain dawn | Urban Vintage | [Photo page](https://unsplash.com/photos/landscape-photography-of-mountain-hit-by-sun-rays-78A265wPiO4) · [Original](https://images.unsplash.com/photo-1469474968028-56623f02e42e) |
| `bg5.avif` | City skyline | Sean Pollock | [Photo page](https://unsplash.com/photos/low-angle-photo-of-city-high-rise-buildings-during-daytime-PhYq704ffdA) · [Original](https://images.unsplash.com/photo-1486406146926-c627a92ad1ab) |
| `bg6.avif` | Quiet corridors | Nastuh Abootalebi | [Photo page](https://unsplash.com/photos/hallway-between-glass-panel-doors-yWwob8kwOCk) · [Original](https://images.unsplash.com/photo-1497366754035-f200968a6e72) |
| `bg7.avif` | Violet flow | Milad Fakurian | [Photo page](https://unsplash.com/photos/blue-orange-and-yellow-wallpaper-E8Ufcyxz514) · [Original](https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe) |
| `bg8.avif` | Dream colors | Rodion Kutsaiev | [Photo page](https://unsplash.com/photos/a-close-up-of-water-droplets-on-a-window-pVoEPpLw818) · [Original](https://images.unsplash.com/photo-1550684848-fac1c5b4e853) |

As of October 27, 2026, all eight photo pages identified the [Unsplash License](https://unsplash.com/license) as applicable, permitting free commercial and noncommercial use, including copying, modification and distribution. Images must not be sold without significant modification or compiled to reproduce a similar or competing image service. Each wallpaper remains subject to its asset license and is not relicensed under the project's GPL.
