import { join, sep } from 'node:path';
import { getContentSecurityPolicy } from '../content-security-policy.cjs';
import { walkAst } from './ast.mjs';

/**
 * 校验 Chrome 扩展 connect-src 覆盖外部 API 与主机权限
 * @param {string} root
 * @param {Array<{ file: string, ast: any }>} parsedJsSources
 */
export function inspectExtensionManifestPermissions(root, parsedJsSources) {
    const extManifest = getContentSecurityPolicy().extensionPolicy;

    const hostPermDomains = extManifest.host_permissions.map(pattern => {
        if (!/^https:\/\/[\w.-]+\/[^*]+\*$/.test(pattern)) throw new Error('扩展授权路径无效: ' + pattern);
        return new URL(pattern).hostname;
    });

    const csp = extManifest.content_security_policy?.extension_pages || '';
    const connectSrcMatch = csp.match(/connect-src\s+([^;]+)/);
    const connectSrcDomains = connectSrcMatch
        ? [...connectSrcMatch[1].matchAll(/https:\/\/([a-zA-Z0-9.-]+\.[a-z]{2,})/g)]
            .map(m => m[1])
            .sort()
        : [];

    const netSources = parsedJsSources.filter(({ file }) =>
        ['modules', 'core', 'config', 'utils'].some(dir => file.startsWith(join(root, 'src', 'js', dir) + sep)));
    // 跳转、致谢链接及 img.src 不经过 connect-src。
    const externalLinks = new Map([
        [join(root, 'src/js/config/engines.js'), ['https://www.bing.com/search?', 'https://www.bing.com/images/search?',
            'https://www.google.com/search?', 'https://lens.google.com/uploadbyurl']],
        [join(root, 'src/js/config/constants.js'), ['https://unsplash.com/license', 'https://github.com/', 'https://open-meteo.com/en/licence']],
        [join(root, 'src/js/utils/bookmark-model.js'), ['https://a.favicon.im/', 'https://www.google.com/s2/favicons?']]
    ]);
    const codeApiDomains = new Set();
    for (const { ast, file } of netSources) {
        const links = externalLinks.get(file);
        walkAst(ast, node => {
            const text = node.type === 'Literal' && typeof node.value === 'string'
                ? node.value
                : node.type === 'TemplateElement' ? node.value.raw : '';
            if (!text || links?.some(prefix => text.startsWith(prefix))) return;
            for (const m of text.matchAll(/https:\/\/([a-zA-Z0-9.-]+\.[a-z]{2,})(?:[/?'"`$]|$)/g)) {
                if (text.slice(0, m.index).endsWith('href="')) continue;
                codeApiDomains.add(m[1]);
            }
            if (text.includes('.wikipedia.org/w/api.php')) {
                codeApiDomains.add('en.wikipedia.org');
                codeApiDomains.add('zh.wikipedia.org');
            }
        });
    }
    const sortedCodeDomains = Array.from(codeApiDomains).sort();

    /** @type {string[]} */
    const errors = [];
    for (const domain of sortedCodeDomains) {
        if (!connectSrcDomains.includes(domain)) {
            errors.push(`API 域名 ${domain} 缺失 CSP connect-src 白名单`);
        }
    }
    for (const domain of hostPermDomains) {
        if (!connectSrcDomains.includes(domain)) {
            errors.push(`host_permissions 包含 ${domain} 但 connect-src 遗漏`);
        }
    }
    if (errors.length > 0) throw new Error(errors.join(' | '));
    return sortedCodeDomains.length;
}
