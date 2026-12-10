// 纯单元测试不依赖构建产物：文件名以 `-unit` 结尾即视为单元测试。
// 早期两份未带后缀的纯单元测试按例外清单保留，避免因改名打断文档与报告引用。
// 新增测试默认需要构建；确为纯单元测试时按命名约定加 `-unit` 即可。
const UNIT_SUFFIX_EXCEPTIONS = new Set([
  'data-pure-models.test.mjs',
  'infra-icon-sync.test.mjs'
]);

/**
 * @param {string} file 测试文件名（含 `.test.mjs`）
 * @returns {boolean}
 */
export function isStandaloneTest(file) {
  return file.endsWith('-unit.test.mjs') || UNIT_SUFFIX_EXCEPTIONS.has(file);
}

/** @param {string[]} files */
export function requiresBuild(files) {
  return files.some(file => !isStandaloneTest(file));
}
