import { createServer } from 'node:http';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { extname, join, normalize, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildAppJavaScript } = require('../../scripts/build.cjs');
const { MIME_TYPES } = require('../../scripts/mime-types.cjs');

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const previewServerPath = fileURLToPath(new URL('../../scripts/server.cjs', import.meta.url));
const runTempDir = process.env.GLASS_TEST_TMPDIR;
export const DIST_DIR = runTempDir ? join(runTempDir, 'dist') : join(__dirname, '..', '..', 'dist');
/** @type {{ app: Uint8Array, version?: string } | undefined} */
let testSnapshot;

/** @type {Set<import('node:http').Server>} */
const activeServers = new Set();
/** @type {Set<import('node:child_process').ChildProcess>} */
const activePreviewProcesses = new Set();

/** @param {import('node:http').Server} server */
function closeHttpServer(server) {
  activeServers.delete(server);
  return new Promise(resolve => {
    const timer = setTimeout(resolve, 1000);
    timer.unref();
    server.close(() => {
      clearTimeout(timer);
      resolve(undefined);
    });
    server.closeAllConnections?.();
  });
}

/** @param {import('node:child_process').ChildProcess} child */
async function closePreviewChild(child) {
  activePreviewProcesses.delete(child);
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close').catch(() => {});
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let killTimer;
  try {
    if (child.pid) {
      try { child.kill('SIGTERM'); } catch {}
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, 2000);
      killTimer.unref();
    }
    await Promise.race([
      closed,
      new Promise(resolve => {
        const waitTimer = setTimeout(resolve, 2500);
        waitTimer.unref();
      }),
    ]);
  } finally {
    if (killTimer) clearTimeout(killTimer);
  }
}

function registerServerExitHooks() {
  const g = /** @type {{ __SERVER_HOOKS_REGISTERED__?: boolean }} */ (globalThis);
  if (g.__SERVER_HOOKS_REGISTERED__) return;
  g.__SERVER_HOOKS_REGISTERED__ = true;
  const cleanupAll = () => {
    for (const s of activeServers) {
      try { s.closeAllConnections?.(); } catch {}
      try { s.close(); } catch {}
    }
    activeServers.clear();
    for (const p of activePreviewProcesses) {
      try {
        if (p.exitCode === null && p.signalCode === null) {
          if (p.connected) p.disconnect();
          else p.kill('SIGTERM');
        }
      } catch {}
    }
    activePreviewProcesses.clear();
  };
  process.on('exit', cleanupAll);
  process.on('uncaughtExceptionMonitor', cleanupAll);
}
registerServerExitHooks();

async function registerTestAfterHook() {
  if (!process.env.NODE_TEST_CONTEXT) return;
  const g = /** @type {{ __SERVER_TEST_AFTER_REGISTERED__?: boolean }} */ (globalThis);
  if (g.__SERVER_TEST_AFTER_REGISTERED__) return;
  g.__SERVER_TEST_AFTER_REGISTERED__ = true;
  const { after } = await import('node:test');
  after(async () => {
    await Promise.allSettled([
      ...[...activeServers].map(closeHttpServer),
      ...[...activePreviewProcesses].map(closePreviewChild),
    ]);
  });
}

await registerTestAfterHook();

/**
 * @param {number} [port]
 * @param {string} [root]
 * @param {Record<string, string | ((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void)>} [customRoutes]
 */
export function startServer(port = 0, root = DIST_DIR, customRoutes = {}, { testMode = true } = {}) {
  const useTestApp = testMode && root === DIST_DIR;
  if (useTestApp && runTempDir && !testSnapshot) {
    // 运行器为整个测试进程提供同一份不可变快照。
    const app = readFileSync(join(runTempDir, 'app.test.js'));
    testSnapshot = { app, version: app.toString().match(/window\.__GLASS_BUILD_APP__="([^"]+)";/)?.[1] };
  }
  let testApp = useTestApp ? testSnapshot?.app : undefined;
  let testVersion = useTestApp ? testSnapshot?.version : undefined;
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      try {
        let p = normalize(decodeURIComponent((req.url || '/').split('?')[0]));
        if (customRoutes[p]) {
          const handler = customRoutes[p];
          if (typeof handler === 'string') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
            res.end(handler);
            return;
          }
          return handler(req, res);
        }
        if (p === '/') p = '/index.html';
        const file = join(root, p);
        // 🛡️ 防目录遍历：禁止越过 root 服务任意本地文件（与 scripts/server.cjs 同等守卫）
        const rel = relative(root, file);
        if (rel.startsWith('..') || isAbsolute(rel)) {
          res.writeHead(403);
          res.end('403');
          return;
        }
        let data;
        const requestedVersion = /^\/app-builds\/([^/]+)\.js$/.exec(p)?.[1];
        if (useTestApp && requestedVersion) {
          if (!runTempDir) {
            const version = readFileSync(join(root, 'index.html'), 'utf-8')
              .match(/window\.__GLASS_BUILD_HTML__="([^"]+)"/)?.[1];
            if (version === requestedVersion && version !== testVersion) {
              const built = buildAppJavaScript({ testMode: true, version });
              testApp = built.outputFiles?.[0]?.contents;
              testVersion = version;
            }
          }
          if (requestedVersion === testVersion) data = testApp;
        }
        data ??= readFileSync(file);
        res.writeHead(200, { 'Content-Type': /** @type {Record<string, string>} */ (MIME_TYPES)[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('404');
      }
    });

    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      activeServers.add(server);
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        port: actualPort,
        server,
        close: () => {
          activeServers.delete(server);
          return new Promise(resolve => {
            server.close(resolve);
            server.closeAllConnections();
          });
        },
      });
    });
  });
}

/** 启动真实预览服务，用 IPC 读取实际监听端口。
 * @param {{ args?: string[], env?: Record<string, string | undefined> }} [options]
 */
export async function startPreviewServer({ args = [], env = {} } = {}) {
  const child = fork(previewServerPath, ['--no-watch', ...args], {
    env: { ...process.env, AUTO_OPEN: '0', ...env, PORT: '0' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  activePreviewProcesses.add(child);
  const closed = once(child, 'close');
  const close = async () => {
    activePreviewProcesses.delete(child);
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { child.kill('SIGTERM'); } catch {}
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, 2000);
      timer.unref();
      try { return await closed; }
      finally { clearTimeout(timer); }
    }
    return closed;
  };
  try {
    const [port] = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(10000) }),
      closed.then(([code, signal]) => { throw new Error(`预览服务在监听前退出 (${code ?? signal})`); }),
    ]);
    if (!Number.isInteger(port) || port <= 0) throw new Error(`无效的预览服务端口: ${port}`);
    return { port, close };
  } catch (error) {
    activePreviewProcesses.delete(child);
    await close().catch(() => {});
    throw error;
  }
}
