import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 深度遍历 Acorn AST 节点
 * @param {any} node
 * @param {(n: any) => void} visit
 */
export function walkAst(node, visit) {
    if (!node || typeof node.type !== 'string') return;
    visit(node);
    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const item of value) walkAst(item, visit);
        } else if (value && typeof value === 'object' && typeof value.type === 'string') {
            walkAst(value, visit);
        }
    }
}

/**
 * @param {string} content
 * @param {number} index
 */
export function getLineCol(content, index) {
    const prefix = content.slice(0, index);
    const line = prefix.split('\n').length;
    const lastNewline = prefix.lastIndexOf('\n');
    const col = lastNewline === -1 ? index + 1 : index - lastNewline;
    return { line, col };
}

/**
 * 递归收集目录下满足条件的文件路径（按字典序排序）
 * @param {string} dir
 * @param {(name: string, fullPath: string) => boolean} predicate
 * @returns {string[]}
 */
export function collectFiles(dir, predicate) {
    /** @type {string[]} */
    const results = [];
    if (!existsSync(dir)) return results;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) results.push(...collectFiles(full, predicate));
        else if (entry.isFile() && predicate(entry.name, full)) results.push(full);
    }
    return results.sort();
}
