/**
 * 文档相对链接检查：根目录、docs/ 与 .github/ 下的 Markdown 中的本地链接必须指向真实文件。
 * 支持 Markdown 行内链接/图片与 HTML 的 `<a href>`、`<img src>`；外链与纯锚点不参与检查。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';

/** 需要递归检查的目录；根目录只取自身一层的 Markdown。 */
const SCAN_DIRS = ['docs', '.github'];

/**
 * 收集待检查文档（相对仓库根目录）。
 * @param {string} root
 * @returns {string[]}
 */
function collectDocFiles(root) {
    /** @type {string[]} */
    const found = readdirSync(root).filter(name => name.endsWith('.md'));
    /** @param {string} dir 相对仓库根目录 */
    const walk = (dir) => {
        const absolute = join(root, dir);
        if (!existsSync(absolute)) return;
        for (const entry of readdirSync(absolute, { withFileTypes: true })) {
            if (entry.name.startsWith('.')) continue;
            const child = `${dir}/${entry.name}`;
            if (entry.isDirectory()) walk(child);
            else if (entry.name.endsWith('.md')) found.push(child);
        }
    };
    for (const dir of SCAN_DIRS) walk(dir);
    return found.sort();
}

/**
 * @param {string} root
 * @returns {{ checked: number, files: string[], failures: Array<{ file: string, line: number, target: string, reason: string }> }}
 */
export function inspectDocLinks(root) {
    const files = collectDocFiles(root);
    /** @type {Array<{ file: string, line: number, target: string, reason: string }>} */
    const failures = [];
    let checked = 0;

    /** @param {string} file @param {string} absolute @param {number} line @param {string} target */
    const verify = (file, absolute, line, target) => {
        const withoutFragment = target.split('#')[0].split('?')[0];
        if (!withoutFragment) return;
        let decoded;
        try {
            decoded = decodeURIComponent(withoutFragment);
        } catch {
            failures.push({ file, line, target, reason: '路径编码无法解析' });
            return;
        }
        const targetPath = resolve(dirname(absolute), decoded);
        if (existsSync(targetPath)) return;
        failures.push({ file, line, target, reason: `目标不存在（解析为 ${relative(root, targetPath)}）` });
    };

    /** @param {string} target @returns {boolean} */
    const isLocal = (target) => Boolean(target) && !target.startsWith('#') && !/^[a-z][a-z0-9+.-]*:/i.test(target);

    for (const file of files) {
        const absolute = join(root, file);
        const lines = readFileSync(absolute, 'utf-8').split(/\r?\n/);
        lines.forEach((line, index) => {
            // 1. Markdown：行内链接与图片同为 `](target)`；`<target>` 与标题写法按需剥离。
            for (let at = line.indexOf(']('); at !== -1; at = line.indexOf('](', at + 1)) {
                const close = line.indexOf(')', at);
                if (close === -1) continue;
                const raw = line.slice(at + 2, close).trim();
                const target = raw.startsWith('<') ? raw.slice(1, raw.indexOf('>')) : raw.split(/\s+/)[0];
                if (!isLocal(target)) continue;
                checked++;
                verify(file, absolute, index + 1, target);
            }
            // 2. HTML：README 的徽章与图片链接。只认具体的相对路径，
            //    形如 `${...}` 或 `...` 的占位、示例写法（常出现在正文引用的片段里）跳过。
            for (const match of line.matchAll(/<(?:a|img)\b[^>]*?(?:href|src)=["']([^"']+)["']/gi)) {
                const target = match[1].trim();
                if (!isLocal(target) || !/^[\w./%\-]+$/.test(target) || !/[A-Za-z0-9]/.test(target)) continue;
                checked++;
                verify(file, absolute, index + 1, target);
            }
        });
    }

    return { checked, files, failures };
}

/**
 * 历史报告索引完整性：docs/reports 下每篇报告都必须在 README.md 中登记。
 * @param {string} root
 * @returns {{ total: number, missing: string[] }}
 */
export function inspectReportIndex(root) {
    const reportsDir = join(root, 'docs', 'reports');
    const indexPath = join(reportsDir, 'README.md');
    if (!existsSync(indexPath)) return { total: 0, missing: ['docs/reports/README.md'] };
    const index = readFileSync(indexPath, 'utf-8');
    const reports = readdirSync(reportsDir)
        .filter(name => name.endsWith('.md') && name !== 'README.md')
        .sort();
    const missing = reports.filter(name => !index.includes(`(./${name})`) && !index.includes(`(${name})`));
    return { total: reports.length, missing };
}
