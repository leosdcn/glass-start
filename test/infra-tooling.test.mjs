/** 开发工具冒烟：测试运行器、Chrome 会话清理、W3C 校验与预览路径安全；其余工具细节不在默认回归中展开。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { validateW3c } from '../scripts/validate-w3c.mjs';
import { launchChrome } from './support/cdp.mjs';
import { waitFor } from './support/helpers.mjs';
import { startPreviewServer } from './support/server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const exec = promisify(execFile);

function sandbox(t) {
  const dir = mkdtempSync(join(process.env.GLASS_TEST_TMPDIR || tmpdir(), 'glass-cleanup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function node(args, { cwd = root, env = {} } = {}) {
  /** @type {Record<string, string | undefined>} */
  const childEnv = { ...process.env, ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  return exec(process.execPath, args, { cwd, env: childEnv, timeout: 30000 });
}

function processTable() {
  return execFileSync('ps', ['-axo', 'pid=,pgid=,stat=,command='], { encoding: 'utf8', timeout: 2000 })
    .trim().split('\n').map(line => {
      const [, pid, group, state, command] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      return { pid: Number(pid), group: Number(group), state, command };
    });
}

async function validatePage(css, messages = [], options = {}) {
  const directory = mkdtempSync(join(process.env.GLASS_TEST_TMPDIR || tmpdir(), 'glass-validation-'));
  const html = `<!doctype html>\n<html lang="en">\n<head>\n<link rel="canonical" href="https://start.test/nested/">\n<style>\n${css}\n</style>\n</head>\n<body style="color:red"></body></html>`;
  const output = [], requests = [];
  try {
    mkdirSync(join(directory, 'dist'));
    writeFileSync(join(directory, 'dist/index.html'), html);
    writeFileSync(join(directory, 'package.json'), '{"version":"5.5.0"}');
    const code = await validateW3c({ rootDir: directory, documentUrl: '',
      log: message => output.push(message), error: message => output.push(message),
      fetchImpl: /** @type {typeof fetch} */ (async (url, request) => {
        requests.push({ url, ...request });
        return /** @type {any} */ ({ ok: true, json: async () => ({ messages }) });
      }), ...options });
    return { code, html, requests, output: output.join('\n') };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

test('Chrome 会话释放进程组和配置目录，Crashpad 不使用宿主目录', async t => {
  const dir = sandbox(t);
  const original = process.env.CHROME_PROFILE_DIR;
  process.env.CHROME_PROFILE_DIR = dir;
  const checkProcesses = process.platform !== 'win32';
  const crashpads = () => processTable().filter(({ command }) => /(?:\/|^)chrome_crashpad_handler(?:\s|$)/.test(command));
  let chrome;
  try {
    const before = checkProcesses ? new Set(crashpads().map(({ pid }) => pid)) : null;
    chrome = await launchChrome({ url: 'about:blank', testMode: true });
    assert.equal(dirname(chrome.profileDir), dir);
    assert.equal(existsSync(chrome.profileDir), true);
    if (checkProcesses) {
      // 同轮的其他 Chrome 测试也可能启动，独立配置目录都使用同一命名前缀。
      const newCrashpads = crashpads().filter(({ pid }) => !before.has(pid));
      for (const { command } of newCrashpads) assert.match(command, /--database=.*[\\/]glass-start-(?:test|preview)-/);
      assert.ok(processTable().some(({ pid, group }) => pid === chrome.pid && group === pid));
    }
    await chrome.close();
    if (checkProcesses) await waitFor(() => !processTable().some(({ group, state, command }) =>
      (group === chrome.pid || command.includes(chrome.profileDir)) && !state.startsWith('Z')), 'Chrome process group and tagged helpers exited');
    assert.equal(existsSync(chrome.profileDir), false);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    if (original === undefined) delete process.env.CHROME_PROFILE_DIR;
    else process.env.CHROME_PROFILE_DIR = original;
    await chrome?.close();
  }
});

test('页面、Worker 类型检查或构建被信号终止时不启动测试', { skip: process.platform === 'win32' }, async t => {
  const cwd = sandbox(t);
  for (const dir of ['test/support', 'scripts', 'node_modules/typescript/bin']) {
    mkdirSync(join(cwd, dir), { recursive: true });
  }
  for (const file of ['test/run.mjs', 'test/support/test-selection.mjs', 'test/support/chrome-processes.mjs']) {
    copyFileSync(join(root, file), join(cwd, file));
  }
  writeFileSync(join(cwd, 'node_modules/typescript/bin/tsc'),
    "if (process.argv[3].endsWith('/' + process.env.STOP_STEP)) process.kill(process.pid, 'SIGTERM')");
  writeFileSync(join(cwd, 'scripts/build.cjs'),
    "if (process.env.STOP_STEP === 'build') process.kill(process.pid, 'SIGTERM')");
  const executed = join(cwd, 'test-ran');
  writeFileSync(join(cwd, 'test/smoke.test.mjs'),
    "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('../test-ran', import.meta.url), '')");
  for (const step of ['tsconfig.json', 'tsconfig.sw.json', 'build']) {
    await assert.rejects(node(['test/run.mjs'], { cwd, env: { STOP_STEP: step } }),
      { code: 143, stderr: /SIGTERM/ });
    assert.equal(existsSync(executed), false, step);
  }
  await node(['test/run.mjs'], { cwd });
  assert.equal(existsSync(executed), true);
  const extra = join(cwd, 'test-ran-second');
  writeFileSync(join(cwd, 'test/smoke-second.test.mjs'),
    "import { appendFileSync } from 'node:fs'; appendFileSync(new URL('../test-ran-second', import.meta.url), 'once')");
  unlinkSync(executed);
  await node(['test/run.mjs', 'SMOKE.TEST', 'second', 'smoke'], { cwd });
  assert.equal(existsSync(executed), true);
  assert.equal(readFileSync(extra, 'utf8'), 'once');
  unlinkSync(executed);
  await assert.rejects(node(['test/run.mjs', 'smoke', 'misspelled-filter'], { cwd }),
    { code: 1, stderr: /misspelled-filter/ });
  assert.equal(existsSync(executed), false);
});

test('现代 CSS 校验仍阻断真实语法、属性值与注册描述符错误', async () => {
  for (const css of ['.card{color:not-a-color}', '.card{colr:red}', '.card{line-clamp:banana}',
    '@property --x{syntax:"<color>";inherits:banana;initial-value:red}', '@property --x{initial-value:red}',
    '.card{top:calc(1px + 2)}', '.card{--offset:red;top:var(--offset)}',
    '@property --tone{syntax:"<color>";inherits:false;initial-value:red}.card{--tone:1px}',
    '.card{color:red', '/* stylelint-disable */ .card{color:not-a-color}']) {
    const result = await validatePage(css);
    assert.equal(result.code, 1, `${css}\n${result.output}`);
    assert.equal(result.requests.length, 0, 'CSS 失败后无需消耗在线请求');
  }
});

test('Nu 服务与校验文档来源可独立覆盖，服务失败和异常响应仍为未完成', async () => {
  const validatorUrl = 'http://127.0.0.1:8888/?out=json';
  const result = await validatePage('.card{color:red}', [], { validatorUrl, documentUrl: 'https://other.test/start/' });
  assert.equal(result.code, 0, result.output);
  assert.equal(result.requests[0].url, validatorUrl);
  assert.equal(result.requests[0].headers['Content-Location'], 'https://other.test/start/');
  assert.equal(result.requests[0].body, result.html);
  const invalidUrl = await validatePage('.card{color:red}', [], { documentUrl: 'file:///tmp/index.html' });
  assert.equal(invalidUrl.code, 2);
  assert.equal(invalidUrl.requests.length, 0);
  const rateLimited = new Response('rate limited', { status: 429 });
  const limited = await validatePage('.card{color:red}', [], { fetchImpl: async () => rateLimited });
  assert.equal(limited.code, 2, limited.output);
  assert.match(limited.output, /HTTP 429/);
  assert.equal(rateLimited.bodyUsed, true);
  for (const fetchImpl of [
    async () => { throw new Error('network unavailable'); },
    async () => ({ ok: false, status: 503, statusText: 'unavailable' }),
    async () => ({ ok: true, json: async () => ({}) })
  ]) {
    const incomplete = await validatePage('.card{color:red}', [], { fetchImpl });
    assert.equal(incomplete.code, 2, incomplete.output);
  }
});

test('预览允许产物入口链接，阻止静态文件链接逃出产物目录', {
  timeout: 10000, skip: process.platform === 'win32'
}, async t => {
  const directory = mkdtempSync(join(process.env.GLASS_TEST_TMPDIR || tmpdir(), 'glass-preview-links-'));
  const build = join(directory, 'build');
  mkdirSync(build);
  writeFileSync(join(build, 'index.html'), '<title>Preview</title>');
  writeFileSync(join(directory, 'outside.txt'), 'outside preview');
  symlinkSync(build, join(directory, 'dist'));
  symlinkSync(join(directory, 'outside.txt'), join(build, 'outside.txt'));
  let server;
  t.after(async () => {
    try { await server?.close(); } finally { rmSync(directory, { recursive: true, force: true }); }
  });
  server = await startPreviewServer({ env: { GLASS_TEST_TMPDIR: directory } });
  const url = 'http://127.0.0.1:' + server.port;
  assert.equal((await fetch(url + '/', {signal:t.signal})).status, 200);
  const response = await fetch(url + '/outside.txt', {signal:t.signal});
  assert.equal(response.status, 403);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(await response.text(), '403 Forbidden');
});

test('测试失败遗留监听服务时，运行器仍自动回收句柄并正常退出', async t => {
  const dir = sandbox(t);
  const scriptPath = join(dir, 'leaked-server.test.mjs');
  const serverModuleUrl = pathToFileURL(join(root, 'test/support/server.mjs')).href;
  writeFileSync(scriptPath, `
import assert from 'node:assert/strict';
import test from 'node:test';
import { startServer } from ${JSON.stringify(serverModuleUrl)};

test('intentional failure leaves server open', async () => {
  await startServer(0, ${JSON.stringify(dir)});
  assert.fail('intentional');
});
`);
  await assert.rejects(
    node(['--test', '--test-timeout=10000', scriptPath], { cwd: root }),
    /** @param {any} error */ error => error.code === 1 && !error.killed
  );
});
