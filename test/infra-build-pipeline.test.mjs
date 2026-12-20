import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { waitFor } from './support/helpers.mjs';
import { DIST_DIR, startServer } from './support/server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const exec = promisify(execFile);
const serverModule = new URL('./support/server.mjs', import.meta.url).href;

function temporaryDirectory(t) {
  const dir = fs.mkdtempSync(join(process.env.GLASS_TEST_TMPDIR || tmpdir(), 'glass-pipeline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function node(args, { cwd = root, env = {} } = {}) {
  /** @type {Record<string, string | undefined>} */
  const childEnv = { ...process.env, ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  return exec(process.execPath, args, { cwd, env: childEnv, timeout: 30000 });
}

function imagePath(file) {
  const hash = createHash('sha256').update(fs.readFileSync(join(DIST_DIR, file))).digest('hex').slice(0, 24);
  return `image-builds/${hash}/${file}`;
}

test('网页壁纸和书签图标的指纹与实际字节一致，兼容路径保留', () => {
  const html = fs.readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
  for (const folder of ['wallpapers', 'icons']) {
    for (const name of fs.readdirSync(join(DIST_DIR, folder)).filter(name => /[.](png|avif)$/.test(name))) {
      const file = folder + '/' + name;
      const versioned = imagePath(file);
      assert.deepEqual(fs.readFileSync(join(DIST_DIR, versioned)), fs.readFileSync(join(root, 'public', file)));
      assert.ok(html.includes(versioned.split('/')[1]), file);
    }
  }
});

test('并发网页构建各自产生一致快照，测试服务不读取随后发布的 dist', async t => {
  const dir = temporaryDirectory(t);
  const cwd = join(dir, 'project');
  fs.mkdirSync(cwd);
  for (const name of ['.gitignore', 'scripts', 'src', 'public', 'package.json', 'bookmarks.json', 'sw.js', 'LICENSE']) {
    fs.cpSync(join(root, name), join(cwd, name), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  }
  fs.symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'junction');
  const snapshotA = join(dir, 'run-a');
  const snapshotB = join(dir, 'run-b');
  const clock = join(dir, 'build-clock.cjs');
  const ready = join(dir, 'ready');
  const release = join(dir, 'release');
  fs.writeFileSync(clock, `
    const fs = require('node:fs');
    Date.now = () => Number(process.env.BUILD_TIME);
    const symlink = fs.symlinkSync;
    fs.symlinkSync = (target, link, type) => {
      if (process.env.BUILD_PAUSE && link.endsWith('-link')) {
        fs.writeFileSync(${JSON.stringify(ready)}, '');
        const delay = new Int32Array(new SharedArrayBuffer(4));
        const deadline = performance.now() + 15000;
        while (!fs.existsSync(${JSON.stringify(release)})) {
          if (performance.now() > deadline) throw new Error('publish barrier timed out');
          Atomics.wait(delay, 0, 0, 20);
        }
      }
      return symlink(target, link, type);
    };
  `);
  const build = (snapshot, i, env) =>
    node(['--require', clock, 'scripts/build.cjs', `--test-snapshot=${snapshot}`], {
      cwd, env: { BUILD_TIME: String(1790000000000 + i), ...env }
    });
  const second = Promise.allSettled([build(snapshotB, 1, { BUILD_PAUSE: '1' })]);
  try {
    await waitFor(() => fs.existsSync(ready), 'second build ready to publish', 12000);
    await build(snapshotA, 0);
  } finally {
    fs.writeFileSync(release, '');
    const [result] = await second;
    if (result.status === 'rejected') throw result.reason;
  }

  const read = (directory, name) => fs.readFileSync(join(directory, name), 'utf8');
  const buildId = directory => read(directory, 'index.html').match(/__GLASS_BUILD_HTML__="([^"]+)"/)?.[1];
  const verify = (directory, version) => {
    const html = read(directory, 'index.html');
    assert.ok(html.includes(`window.__GLASS_BUILD_HTML__="${version}"`));
    assert.ok(html.includes(`<script src="./app-builds/${version}.js" defer></script>`));
    assert.ok(html.includes('"ui.a.clean.minimal.glass.browser.start":"极简纯净的毛玻璃浏览器起始页。"'),
      '首屏脚本保留 UTF-8 字典，避免将中文重新编码为转义串');
    assert.ok(read(directory, `app-builds/${version}.js`).includes(`window.__GLASS_BUILD_APP__="${version}"`));
    assert.ok(read(directory, 'sw.js').includes(JSON.stringify(version)));
    assert.ok(fs.existsSync(join(directory, 'wallpapers/bg1.avif')));
  };
  for (const [i, snapshot] of [snapshotA, snapshotB].entries()) {
    const version = buildId(join(snapshot, 'dist'));
    assert.match(version, new RegExp(`^app-core-v${1790000000000 + i}-[0-9a-f]{16}$`));
    verify(join(snapshot, 'dist'), version);
    assert.match(read(snapshot, 'app.test.js'), new RegExp(`__GLASS_BUILD_APP__="${version}"`));
  }
  const dist = join(cwd, 'dist');
  const publishedVersion = buildId(dist);
  assert.equal(publishedVersion, buildId(join(snapshotB, 'dist')));
  const previousScript = `app-builds/${buildId(join(snapshotA, 'dist'))}.js`;
  assert.equal(read(dist, previousScript), read(join(snapshotA, 'dist'), previousScript));
  verify(dist, publishedVersion);
  assert.equal(fs.lstatSync(dist).isSymbolicLink(), true);
  assert.match(fs.realpathSync(dist), /[/\\]\.dist-build-[^/\\]+$/);

  const snapshot = publishedVersion === buildId(join(snapshotA, 'dist')) ? snapshotB : snapshotA;
  const script = `app-builds/${buildId(join(snapshot, 'dist'))}.js`;
  await node(['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { join } from 'node:path';
    import { startServer } from ${JSON.stringify(serverModule)};
    const readFileSync = fs.readFileSync;
    const appPath = join(process.env.GLASS_TEST_TMPDIR, 'app.test.js');
    let appReads = 0;
    fs.readFileSync = (file, ...options) => {
      if (file === appPath) appReads++;
      return readFileSync(file, ...options);
    };
    syncBuiltinESMExports();
    for (const testMode of [false, true, true]) {
      const server = await startServer(0, undefined, {}, { testMode });
      try {
        const script = ${JSON.stringify(script)};
        for (const file of ['index.html', script, 'sw.js']) {
          const res = await fetch('http://127.0.0.1:' + server.port + '/' + file);
          assert.ok(res.ok);
          const expected = testMode && file === script ? 'app.test.js' : join('dist', file);
          assert.equal(await res.text(), readFileSync(join(process.env.GLASS_TEST_TMPDIR, expected), 'utf8'));
        }
      } finally { await server.close(); }
      assert.equal(appReads, testMode ? 1 : 0);
    }
  `], { cwd, env: { GLASS_TEST_TMPDIR: snapshot } });

  // 本地回收产物也必须校验正文指纹，损坏的上一版脚本不能带入新发布。
  fs.writeFileSync(join(dist, script), 'window.__GLASS_BUILD_APP__="app-core-v9";');
  await node(['scripts/build.cjs'], { cwd });
  assert.equal(fs.existsSync(join(dist, script)), false);
  verify(dist, buildId(dist));
});

test('发布暂存目录失败时恢复上一次完整产物', t => {
  const dir = temporaryDirectory(t);
  const output = join(dir, 'dist');
  const { publishBuild } = require('../scripts/publish-build.cjs');
  publishBuild(output, staging => fs.writeFileSync(join(staging, 'app.js'), 'previous'));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(output).mode & 0o777, 0o777 & ~process.umask());
  }
  assert.throws(() => publishBuild(output, staging => {
    fs.writeFileSync(join(staging, 'app.js'), 'incomplete');
    throw new Error('injected build failure');
  }), /injected build failure/);
  assert.equal(fs.readFileSync(join(output, 'app.js'), 'utf8'), 'previous');
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.startsWith(join(dir, '.dist-build-')) && to === output) throw new Error('injected publish failure');
    rename(from, to);
  });
  assert.throws(() => publishBuild(output, staging => fs.writeFileSync(join(staging, 'app.js'), 'next')),
    /injected publish failure/);
  assert.equal(fs.readFileSync(join(output, 'app.js'), 'utf8'), 'previous');
  assert.deepEqual(fs.readdirSync(dir), ['dist']);
});

test('扩展切换目录时构建被中止，后续发布可恢复备份和回收锁', { skip: process.platform === 'win32' }, async t => {
  const dir = temporaryDirectory(t);
  const output = join(dir, 'extension');
  const backup = join(dir, '.extension-publish', 'previous');
  const modulePath = join(root, 'scripts/publish-build.cjs');
  const { publishBuild } = require(modulePath);
  const write = value => staging => fs.writeFileSync(join(staging, 'app.js'), value);
  publishBuild(output, write('previous'));

  await assert.rejects(node(['-e', `
    const fs = require('node:fs');
    const output = ${JSON.stringify(output)};
    const rename = fs.renameSync;
    fs.renameSync = (source, target) => {
      rename(source, target);
      if (source === output) process.kill(process.pid, 'SIGKILL');
    };
    require(${JSON.stringify(modulePath)}).publishBuild(output, staging =>
      fs.writeFileSync(staging + '/app.js', 'interrupted'));
  `]), { signal: 'SIGKILL' });
  assert.equal(fs.existsSync(output), false);
  assert.equal(fs.readFileSync(join(backup, 'app.js'), 'utf8'), 'previous');

  const rename = fs.renameSync;
  const failure = t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.startsWith(join(dir, '.extension-build-')) && to === output) throw new Error('injected retry failure');
    rename(from, to);
  });
  assert.throws(() => publishBuild(output, write('retry')), /injected retry failure/);
  assert.equal(fs.readFileSync(join(output, 'app.js'), 'utf8'), 'previous');
  failure.mock.restore();

  publishBuild(output, write('next'));
  assert.equal(fs.readFileSync(join(output, 'app.js'), 'utf8'), 'next');
  assert.equal(fs.existsSync(backup), false);
  assert.deepEqual(fs.readdirSync(dir), ['extension'], '回收被中断进程留下的暂存目录和发布锁');
});

test('网页切换前进程被中止时旧入口继续服务，已打开的文件可读完', { skip: process.platform === 'win32' }, async t => {
  const dir = temporaryDirectory(t);
  const output = join(dir, 'dist');
  const modulePath = join(root, 'scripts/publish-build.cjs');
  const { publishWebBuild } = require(modulePath);
  const write = value => staging => fs.writeFileSync(join(staging, 'index.html'), value);
  fs.mkdirSync(output);
  fs.writeFileSync(join(output, 'index.html'), 'legacy');
  publishWebBuild(output, write('previous'));
  assert.equal(fs.lstatSync(output).isSymbolicLink(), true);

  await assert.rejects(node(['-e', `
    const fs = require('node:fs');
    const { join } = require('node:path');
    const output = ${JSON.stringify(output)};
    const rename = fs.renameSync;
    fs.renameSync = (source, target) => {
      if (target === output) process.kill(process.pid, 'SIGKILL');
      rename(source, target);
    };
    require(${JSON.stringify(modulePath)}).publishWebBuild(output, staging =>
      fs.writeFileSync(join(staging, 'index.html'), 'interrupted'));
  `]), { signal: 'SIGKILL' });
  assert.equal(fs.readFileSync(join(output, 'index.html'), 'utf8'), 'previous');

  const file = fs.openSync(join(output, 'index.html'), 'r');
  try {
    publishWebBuild(output, write('next'));
    assert.equal(fs.readFileSync(join(output, 'index.html'), 'utf8'), 'next');
    assert.equal(fs.readFileSync(file, 'utf8'), 'previous');
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith('.dist-build-')),
      [fs.readlinkSync(output).split(/[\\/]/).at(-1)], '中止构建的目录和链接已清理');
  } finally {
    fs.closeSync(file);
  }
});

test('网页构建准备与失败期间持续保留前版产物，已退出进程的 live 符号链接不被清理', { skip: process.platform === 'win32' }, async t => {
  const dir = temporaryDirectory(t);
  const output = join(dir, 'dist');
  const modulePath = join(root, 'scripts/publish-build.cjs');

  // 1. 在独立子进程中构建前一版，使生成该版本的 creator PID 退出死亡
  await node(['-e', `
    const { publishWebBuild } = require(${JSON.stringify(modulePath)});
    const fs = require('node:fs');
    const { join } = require('node:path');
    publishWebBuild(${JSON.stringify(output)}, staging => {
      fs.writeFileSync(join(staging, 'index.html'), 'v1-live');
    });
  `]);

  assert.equal(fs.lstatSync(output).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(join(output, 'index.html'), 'utf8'), 'v1-live');

  // 2. 在当前进程启动后续构建，并在 populate 阶段及失败后验证 v1-live 持续可用未被误删
  const { publishWebBuild } = require(modulePath);
  let checkedDuringPopulate = false;
  assert.throws(() => {
    publishWebBuild(output, staging => {
      // 验证在构建中途，即使前版进程已死亡，dist 依旧完好
      assert.equal(fs.existsSync(output), true, '构建中途 dist 必须存在');
      assert.equal(fs.readFileSync(join(output, 'index.html'), 'utf8'), 'v1-live', '构建中途 dist 必须持续服务前版内容');
      checkedDuringPopulate = true;
      throw new Error('injected compilation failure');
    });
  }, /injected compilation failure/);

  assert.equal(checkedDuringPopulate, true);
  assert.equal(fs.existsSync(output), true, '构建失败后 dist 必须存在');
  assert.equal(fs.readFileSync(join(output, 'index.html'), 'utf8'), 'v1-live', '构建失败后 dist 必须持续服务前版内容');

  // 3. 后续成功构建后，原子切换到新版本
  publishWebBuild(output, staging => {
    fs.writeFileSync(join(staging, 'index.html'), 'v2-live');
  });
  assert.equal(fs.readFileSync(join(output, 'index.html'), 'utf8'), 'v2-live');
});

test('全新发布目录可从线上保留经指纹校验的上一版脚本', async t => {
  const dir = temporaryDirectory(t);
  const assets = join(dir, 'app-builds');
  fs.mkdirSync(assets);
  const version = 'app-core-v1-1111111111111111';
  const asset = `app-builds/${version}.js`;
  fs.writeFileSync(join(assets, 'app-core-v2-2222222222222222.js'), 'new build');
  let script = `window.__GLASS_BUILD_APP__="${version}";`;
  const server = await startServer(0, dir, {
    '/deployed/': `<script>window.__GLASS_BUILD_HTML__="${version}";</script><script src="./${asset}"></script>`,
    ['/deployed/' + asset]: (_req, res) => {
      res.writeHead(200, {'Content-Type':'text/javascript; charset=utf-8'});
      res.end(script);
    }
  });
  const { retainDeployedScript } = require('../scripts/retain-deployed.cjs');
  try {
    const origin = `http://127.0.0.1:${server.port}`;
    assert.equal(await retainDeployedScript(origin + '/first-deploy', dir), undefined);
    assert.equal(await retainDeployedScript(origin + '/deployed', dir), asset);
    assert.equal(fs.readFileSync(join(dir, asset), 'utf8'), script);
    script = 'window.__GLASS_BUILD_APP__="app-core-v9";';
    await assert.rejects(retainDeployedScript(origin + '/deployed', dir), /指纹/);
    assert.equal(fs.readFileSync(join(dir, asset), 'utf8'), `window.__GLASS_BUILD_APP__="${version}";`);
  } finally {
    await server.close();
  }
});
