import { join, sep } from 'node:path';
import { getContentSecurityPolicy } from '../content-security-policy.cjs';
import { walkAst } from './ast.mjs';

/**
 * 校验 Chrome 扩展 Manifest host_permissions、CSP connect-src 与代码内请求的外部 API 域名一致性
 * @param {string} root
 * @param {Array<{ file: string, ast: any }>} parsedJsSources
 */
export function inspectExtensionManifestPermissions(root, parsedJsSources) {
    const extManifest = getContentSecurityPolicy().extensionPolicy;

    const hostPermDomains = (extManifest.host_permissions || [])
        .map(pattern => {
            const m = pattern.match(/^https:\/\/([^/*]+)\/\*$/);
            return m ? m[1] : null;
        })
        .filter(Boolean)
        .sort();

    const csp = extManifest.content_security_policy?.extension_pages || '';
    const connectSrcMatch = csp.match(/connect-src\s+([^;]+)/);
    const connectSrcDomains = connectSrcMatch
        ? [...connectSrcMatch[1].matchAll(/https:\/\/([a-zA-Z0-9.-]+\.[a-z]{2,})/g)]
            .map(m => m[1])
            .sort()
        : [];

    const netSources = parsedJsSources.filter(({ file }) =>
        file.startsWith(join(root, 'src', 'js', 'modules') + sep) || file.startsWith(join(root, 'src', 'js', 'core') + sep));
    const codeApiDomains = new Set();
    for (const { ast } of netSources) {
        walkAst(ast, node => {
            const text = node.type === 'Literal' && typeof node.value === 'string'
                ? node.value
                : node.type === 'TemplateElement' ? node.value.raw : '';
            if (!text) return;
            for (const m of text.matchAll(/https:\/\/([a-zA-Z0-9.-]+\.[a-z]{2,})(?:[/?'"`$]|$)/g)) {
                const domain = m[1];
                if (domain === 'open-meteo.com') continue;
                codeApiDomains.add(domain);
            }
            if (text.includes('.wikipedia.org')) {
                codeApiDomains.add('en.wikipedia.org');
                codeApiDomains.add('zh.wikipedia.org');
            }
        });
    }
    const sortedCodeDomains = Array.from(codeApiDomains).sort();

    /** @type {string[]} */
    const errors = [];
    for (const domain of sortedCodeDomains) {
        if (!hostPermDomains.includes(domain)) {
            errors.push(`API 域名 ${domain} 缺失 host_permissions 授权`);
        }
        if (!connectSrcDomains.includes(domain)) {
            errors.push(`API 域名 ${domain} 缺失 CSP connect-src 白名单`);
        }
    }
    for (const domain of hostPermDomains) {
        if (domain && !connectSrcDomains.includes(domain)) {
            errors.push(`host_permissions 包含 ${domain} 但 connect-src 遗漏`);
        }
    }
    for (const domain of connectSrcDomains) {
        if (!hostPermDomains.includes(domain)) {
            errors.push(`connect-src 包含 ${domain} 但 host_permissions 遗漏`);
        }
    }

    if (errors.length > 0) throw new Error(errors.join(' | '));
    return sortedCodeDomains.length;
}
