const fs = require('node:fs');
const path = require('node:path');
const { compileTailwindCss, executeBuild, PATHS } = require('./build.cjs');
const { replaceOnce } = require('./html-template.cjs');
const { publishBuild, ensureSignalHandlers } = require('./publish-build.cjs');
const { SUPPORTED_LANGUAGES } = require('../src/js/config/language.js');

// 复用网页编译与资源注入，独立输出；失败时保留上一份扩展。
async function buildExtension(output = path.join(PATHS.root, 'extension')) {
    const compiledCss = await compileTailwindCss();
    publishBuild(output, /** @param {string} staging */ staging => {
        const { appVersion, extensionPolicy } = executeBuild(staging, compiledCss, { extension: true });
        const manifest = JSON.parse(fs.readFileSync(path.join(PATHS.src, 'extension/manifest.json'), 'utf8'));
        const versionMatch = appVersion.match(/^(\d+(?:\.\d+){0,3})/);
        manifest.version = versionMatch ? versionMatch[1] : appVersion;
        Object.assign(manifest, extensionPolicy);
        fs.writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
        for (const locale of SUPPORTED_LANGUAGES) {
            const folder = locale.replace('-', '_');
            const messages = JSON.parse(fs.readFileSync(path.join(PATHS.src, 'js/config/locales', `${locale}.json`), 'utf8'));
            const directory = path.join(staging, '_locales', folder);
            fs.mkdirSync(directory, { recursive: true });
            fs.writeFileSync(path.join(directory, 'messages.json'), JSON.stringify({
                extensionName: { message: messages['extension.name'] },
                extensionDescription: { message: messages['extension.description'] }
            }, null, 2) + '\n');
        }
        for (const iconName of Object.values(manifest.icons)) {
            fs.copyFileSync(path.join(PATHS.src, 'extension', iconName), path.join(staging, iconName));
        }

        let html = fs.readFileSync(path.join(staging, 'index.html'), 'utf8');
        // 移除扩展环境的社交/搜索引擎/iOS WebApp Meta 与图标。
        html = html.replace(/<link\b[^>]*rel="(?:canonical|manifest|apple-touch-icon)"[^>]*>/gi, '');
        html = html.replace(/<meta\b[^>]*(?:name="(?:robots|twitter:[^"]+|apple-mobile-web-app-[^"]+|mobile-web-app-capable)"|property="og:[^"]+")[^>]*>/gi, '');
        html = html.replace(/<div\b[^>]*\bid="updateNotice"[^>]*>[\s\S]*?<\/div>/i, '');
        // 外置首屏脚本会阻塞解析；先应用现有样式，避免等待脚本时透出白色画布。
        const initialStyle = html.match(/<style\b[^>]*>[\s\S]*?<\/style>/i)?.[0];
        if (!initialStyle) throw new Error('扩展页面缺少首屏样式');
        html = replaceOnce(html, initialStyle, '');
        html = replaceOnce(html, '<meta charset="UTF-8">',
            `<meta charset="UTF-8"><meta name="color-scheme" content="dark">${initialStyle}`);
        // 保留原位置的阻塞执行顺序，首屏预渲染仍在对应 DOM 解析后执行。
        let scriptIndex = 0;
        html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (tag, attrs, code) => {
            if (/\bsrc\s*=/i.test(attrs)) return tag;
            if (/type="application\/ld\+json"/i.test(attrs)) return '';
            const filename = `bootstrap-${++scriptIndex}.js`;
            fs.writeFileSync(path.join(staging, filename), code);
            return `<script${attrs} src="./${filename}"></script>`;
        });
        fs.writeFileSync(path.join(staging, 'index.html'), html);
        console.log('扩展 index.html (' + (Buffer.byteLength(html) / 1024).toFixed(2) + ' KB)，外置脚本 ' + scriptIndex + ' 个');
        for (const name of ['_headers', 'robots.txt', 'apple-touch-icon.png', 'icons/app/favicon-maskable.svg',
            'icons/app/icon-192.png', 'icons/app/icon-512.png']) {
            fs.rmSync(path.join(staging, name), { force: true });
        }
    });
}

if (require.main === module) {
    ensureSignalHandlers();
    buildExtension().then(() => {
        console.log('\nChrome 扩展已生成：extension/（chrome://extensions → 加载已解压的扩展程序）');
    }).catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
module.exports = { buildExtension };
