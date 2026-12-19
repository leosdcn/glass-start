import { startServer } from './server.mjs';
import { launchPooledPage } from './cdp.mjs';
import assert from 'node:assert/strict';

/** @typedef {{ (method: string, callback: (params: any) => void): () => void; (method: string, params?: Record<string, any>, timeoutMs?: number): Promise<any> }} CDPSend */
/** @typedef {(expression: string) => Promise<any>} EvalJS */

/** CDP 协议错误由 send 报告，页面求值异常统一在此抛出。
 * @param {CDPSend} send
 * @returns {EvalJS}
 */
export const createEvaluator = send => async expression => {
  const response = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  assert.equal(response.exceptionDetails, undefined, JSON.stringify(response.exceptionDetails));
  return response.result?.value;
};

/** @param {number} ms */
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/** @param {EvalJS} evalJS @param {string} key */
export const pressKey = (evalJS, key) => evalJS(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }))`);

/** 注册新文档脚本并返回对应的注销函数，避免跨重载残留。
 * @param {CDPSend} send
 * @param {string} source
 */
export async function addNewDocumentScript(send, source) {
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source });
  return async () => {
    if (identifier) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier }).catch(() => {});
  };
}

/** 构造带 JSONP 脚本拦截的浏览器求值脚本片段（阻止真实外网请求并安全还原）。
 * @param {string} body
 */
export const withJsonpStub = body => `(() => {
  const append = document.body.appendChild;
  const requests = [];
  document.body.appendChild = function(node) {
    if (node.tagName === 'SCRIPT') { requests.push(node); node.type = 'application/x-test'; }
    return append.call(this, node);
  };
  try {
    ${body}
  } finally {
    hideSuggestions();
    document.body.appendChild = append;
  }
})()`;
// 状态轮询超时统一为 10 秒，与 Chrome 启动和导航上限保持一致；轮询在条件满足时即刻返回，不增加开销。
const defaultWaitTimeout = 10000;

/** @param {string} m */
export const tyOf = (m) => {
  const r = /matrix\(1, 0, 0, 1, 0, (-?\d+(?:\.\d+)?)\)/.exec(m);
  return r ? parseFloat(r[1]) : null;
};

/** 响应式状态轮询器：等待表达式求值为真即刻放行，彻底消除盲等 sleep
 * @param {EvalJS | (() => any)} evalJS
 * @param {string} [predicateJs]
 */
export async function waitFor(evalJS, predicateJs = '', timeout = defaultWaitTimeout, interval = 20) {
  const isDirectFn = typeof evalJS === 'function' && evalJS.length === 0;
  const label = typeof predicateJs === 'string' && predicateJs ? predicateJs : (evalJS.name || 'predicate');
  const start = Date.now();
  /** @type {Error | undefined} */
  let lastError;
  while (Date.now() - start < timeout) {
    try {
      const res = await (isDirectFn ? /** @type {() => any} */ (evalJS)() : /** @type {EvalJS} */ (evalJS)(predicateJs));
      if (res) return res;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/Cannot find context|Execution context was destroyed|Inspected target navigated or closed/i.test(message)) {
        throw error;
      }
      lastError = error instanceof Error ? error : new Error(message);
    }
    await new Promise(r => setTimeout(r, interval));
  }
  const causeMsg = lastError ? ` (last error: ${lastError.message})` : '';
  throw new Error(`Timeout after ${timeout}ms waiting for: ${label}${causeMsg}`);
}

/** 仅导航就绪等待允许上下文替换；其他协议错误和页面异常直接报告。
 * @param {CDPSend} send
 * @param {EvalJS} evalJS
 * @param {string} url
 */
export async function navigateAndWait(send, evalJS, url, predicateJs = 'true', timeout = 10000) {
  const navigation = await send('Page.navigate', { url });
  if (navigation.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`);
  /** @type {unknown} */
  let contextError;
  try {
    return await waitFor(/** @param {string} expression */ async expression => {
      try { return await evalJS(expression); }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/CDP command Runtime.evaluate failed \(-32000\): (?:Cannot find context|Execution context was destroyed|Inspected target navigated or closed)/i.test(message)) throw error;
        contextError = error;
        return false;
      }
    }, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete' && (${predicateJs})`, timeout);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (contextError && message.startsWith('Timeout')) throw new Error(message, { cause: contextError });
    throw error;
  }
}

/**
 * 启动一次完整测试会话：本地静态服务 + 无头 Chrome CDP。
 * @param {number} [preferredPort=0] - 静态服务首选端口（默认 0 使用内核动态分配，杜绝 EADDRINUSE）
 */
export async function launchSession(preferredPort = 0, customRoutes = {}) {
  const server = await startServer(preferredPort, undefined, customRoutes);
  let chrome;
  try {
    chrome = await launchPooledPage({ url: `http://127.0.0.1:${server.port}/` });
    const { send, cdpPort } = chrome;
    await send('Page.enable');
    await send('Runtime.enable');
    // 默认关闭系统级减少动效/透明度，避免 CI runner 的无障碍偏好改变玻璃与倾斜断言。
    try {
      await send('Emulation.setEmulatedMedia', { features: [
        { name: 'prefers-reduced-motion', value: 'no-preference' },
        { name: 'prefers-reduced-transparency', value: 'no-preference' }
      ] });
    } catch {}
    const evalJS = createEvaluator(send);
    await waitFor(evalJS, 'typeof openEditModal === "function" && !!document.querySelector(".bookmark-item")');
    return { server, chrome, send, evalJS, port: server.port, cdpPort };
  } catch (error) {
    try { if (chrome) await chrome.close(); } finally { await server.close(); }
    throw error;
  }
}
