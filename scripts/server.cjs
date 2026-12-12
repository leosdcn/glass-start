const http = require('http');
const http2 = require('node:http2');
const fs = require('fs');
const path = require('path');
const { exec, execFile, spawn, spawnSync } = require('child_process');
const os = require('os');
const zlib = require('zlib');
const { createHash, X509Certificate } = require('node:crypto');
const { isIP } = require('node:net');
const { Readable, pipeline } = require('node:stream');
const { main: runFullBuild, startWatch } = require('./build.cjs');

// 终端格式化排版与 ANSI 彩色工具
const { c, LINE_WIDTH, HR_DOUBLE } = require('./terminal.cjs');

const { MIME_TYPES } = require('./mime-types.cjs');
const { BASE_CHROME_FLAGS } = require('./chrome-flags.cjs');

let targetPort = parseInt(process.env.PORT || '3000', 10);
const testSnapshotDir = process.env.GLASS_TEST_TMPDIR;
const DIST_DIR = testSnapshotDir ? path.join(testSnapshotDir, 'dist') : path.join(__dirname, '..', 'dist');
const enableWatch = !testSnapshotDir && !process.argv.includes('--no-watch') && process.env.NO_WATCH !== '1';
const isolatedPreview = process.argv.includes('--isolated');
const chromePreview = process.argv.includes('--chrome');

/**
 * @param {string} root
 * @param {string} relativePath
 * @returns {Promise<{ file: import('node:fs/promises').FileHandle, stats: import('node:fs').Stats } | null>}
 */
async function openStaticFile(root, relativePath) {
    let file;
    try {
        const target = await fs.promises.realpath(path.join(root, relativePath));
        const relative = path.relative(root, target);
        if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
            throw Object.assign(new Error('Static file escapes the build directory'), { code: 'EACCES' });
        }
        file = await fs.promises.open(target, 'r');
    } catch (error) {
        const code = /** @type {NodeJS.ErrnoException} */ (error).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw error;
    }
    try {
        const stats = await file.stat();
        if (stats.isFile()) return { file, stats };
    } catch (error) {
        await file.close();
        throw error;
    }
    await file.close();
    return null;
}

/** @param {X509Certificate} certificate @param {string} host */
function certificateCovers(certificate, host) {
    return Boolean(isIP(host) ? certificate.checkIP(host) : certificate.checkHost(host, { subject: 'never' }));
}

/** @param {{ cert: string, key: string }} pair */
function readSslPair(pair) {
    const cert = fs.readFileSync(pair.cert);
    const key = pair.key === pair.cert ? cert : fs.readFileSync(pair.key);
    return { cert, key, identity: new X509Certificate(cert) };
}

/** @param {string} keypairFile @param {string[]} hosts */
function issuePreviewCertificate(keypairFile, hosts) {
    let stage;
    try {
        const directory = path.dirname(keypairFile);
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        stage = fs.mkdtempSync(path.join(directory, '.preview-'));
        const cert = path.join(stage, 'cert.pem');
        const key = path.join(stage, 'key.pem');
        const result = spawnSync('mkcert', ['-cert-file', cert, '-key-file', key, ...hosts], {
            stdio: 'ignore', timeout: 5000, killSignal: 'SIGKILL'
        });
        if (result.status !== 0) return null;
        const ssl = readSslPair({ cert, key });
        const stagedKeypair = path.join(stage, 'keypair.pem');
        // 私钥与证书一起发布，避免并发启动读到不同批次的文件。
        fs.writeFileSync(stagedKeypair, Buffer.concat([ssl.cert, ssl.key]), { mode: 0o600 });
        fs.renameSync(stagedKeypair, keypairFile);
        return ssl;
    } catch (error) {
        console.warn(`无法保存自动签发的预览证书：${error instanceof Error ? error.message : String(error)}`);
        return null;
    } finally {
        if (stage) fs.rmSync(stage, { recursive: true, force: true });
    }
}

/** @param {string[]} lanIps */
function resolveSslConfig(lanIps) {
    const requireHttps = process.argv.includes('--https') || process.env.HTTPS === '1';
    const autoHttps = process.argv.includes('--auto-https');
    if (!requireHttps && !autoHttps) return null;

    const root = path.join(__dirname, '..');
    const customCert = process.env.SSL_CERT;
    const customKey = process.env.SSL_KEY;
    const hosts = ['localhost', '127.0.0.1', '::1', ...lanIps];

    const custom = customCert && customKey;
    const autoKeypair = '.cert/auto-preview-keypair.pem';
    const candidates = (custom ? [[customCert, customKey]] : [
        ['localhost.pem', 'localhost-key.pem'],
        ['localhost+2.pem', 'localhost+2-key.pem'],
        ['cert.pem', 'key.pem'],
        ['.cert/localhost.pem', '.cert/localhost-key.pem'],
        ['.cert/cert.pem', '.cert/key.pem'],
        [autoKeypair, autoKeypair]
    ]).map(([cert, key]) => ({ cert: path.resolve(root, cert), key: path.resolve(root, key) }));
    const available = candidates.filter(({ cert, key }) => fs.existsSync(cert) && fs.existsSync(key));
    const first = available[0];
    if (!first && custom) {
        throw new Error(`指定的 SSL 证书或私钥不存在: cert=${candidates[0].cert}, key=${candidates[0].key}`);
    }
    if (!custom) {
        const now = Date.now();
        for (const pair of available) {
            const identity = new X509Certificate(fs.readFileSync(pair.cert));
            if (now >= identity.validFromDate.getTime() && now <= identity.validToDate.getTime()
                && hosts.every(host => certificateCovers(identity, host))) return readSslPair(pair);
        }
        if (autoHttps) {
            const generated = issuePreviewCertificate(path.join(root, autoKeypair), hosts);
            if (generated) return generated;
        }
    }
    if (first) return readSslPair(first);
    if (!requireHttps) return null;

    console.error(`\n${c.red}${c.bold}❌ 未检测到本地 SSL 证书文件！${c.reset}`);
    console.error(`  使用 HTTPS 启动需先生成本地受信任证书。推荐使用 mkcert：`);
    console.error(`    1. 安装 mkcert:     ${c.cyan}brew install mkcert${c.reset} (macOS) 或 ${c.cyan}choco install mkcert${c.reset} (Windows)`);
    console.error(`    2. 安装本地根 CA:   ${c.cyan}mkcert -install${c.reset}`);
    console.error(`    3. 签发本地证书:     ${c.cyan}mkcert -cert-file localhost.pem -key-file localhost-key.pem ${hosts.join(' ')}${c.reset}`);
    console.error(`  生成 localhost.pem 和 localhost-key.pem 后再次运行即可。\n`);
    process.exit(1);
}

const lanIps = [...new Set(getLanIps())];
const sslConfig = resolveSslConfig(lanIps);
const isHttps = Boolean(sslConfig);
const protocol = isHttps ? 'https' : 'http';

/** @param {string} header */
function selectCompression(header) {
    const weights = new Map();
    for (const entry of header.split(',')) {
        const match = /^\s*(gzip|deflate|\*)(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(entry);
        if (match) weights.set(match[1].toLowerCase(), Number(match[2] ?? 1));
    }
    const wildcard = weights.get('*') ?? 0;
    const gzip = weights.get('gzip') ?? wildcard;
    const deflate = weights.get('deflate') ?? wildcard;
    if (gzip === 0 && deflate === 0) return null;
    return gzip >= deflate ? 'gzip' : 'deflate';
}

/**
 * @param {import('node:http').IncomingMessage | import('node:http2').Http2ServerRequest} req
 * @param {import('node:http').ServerResponse} res
 */
async function handleStaticRequest(req, res) {
        let asset = null;
        let streamPiped = false;
        try {
            const urlRaw = req.url || '/';
            const pathname = urlRaw.split('?')[0];
            let reqPath;
            try {
                reqPath = decodeURIComponent(pathname);
            } catch {
                res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('400 Bad Request');
                return;
            }
            if (reqPath === '/' || reqPath === '') {
                reqPath = '/index.html';
            }
            
            const safePath = path.normalize(reqPath).replace(/^(\.\.[\/\\])+/, '');
            const filePath = path.join(DIST_DIR, safePath);

            // 防止目录遍历安全漏洞
            const rel = path.relative(DIST_DIR, filePath);
            if (rel.startsWith('..') || path.isAbsolute(rel)) {
                res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('403 Forbidden');
                return;
            }

            // 先打开文件再读取元数据，发布切换后仍可从同一描述符完成当前响应。
            const root = await fs.promises.realpath(DIST_DIR);
            asset = await openStaticFile(root, rel);
            const isFallback = !asset;
            const targetPath = isFallback ? path.join(DIST_DIR, 'index.html') : filePath;
            if (isFallback) {
                const reqExt = path.extname(reqPath).toLowerCase();
                if (reqExt && reqExt !== '.html') {
                    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('404 Not Found');
                    return;
                }
                asset = await openStaticFile(root, 'index.html');
                if (!asset) {
                    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('404 Not Found');
                    return;
                }
            }
            const opened = asset;
            if (!opened) return;
            const { file, stats } = opened;

            const isWallpaper = rel.startsWith('wallpapers' + path.sep) || rel.startsWith('wallpapers/');
            const isIcon = rel.startsWith('icons' + path.sep) || rel.startsWith('icons/')
                || rel === 'apple-touch-icon.png' || rel === 'favicon.ico';
            const isBuildScript = rel.startsWith('app-builds' + path.sep) && path.extname(rel) === '.js';
            const isBuildImage = !isFallback && rel.startsWith('image-builds' + path.sep);
            const isRevalidatedAsset = !isFallback && (isWallpaper || isIcon);

            const ext = path.extname(targetPath).toLowerCase();
            const contentType = /** @type {Record<string, string>} */ (MIME_TYPES)[ext] || 'application/octet-stream';
            const isCompressible = /^(text\/|application\/(javascript|json|manifest\+json)|image\/svg\+xml)/.test(contentType);

            res.setHeader('Content-Type', contentType);
            if (isCompressible) res.setHeader('Vary', 'Accept-Encoding');
            if (!isFallback && !isRevalidatedAsset) {
                res.setHeader('Last-Modified', stats.mtime.toUTCString());
            }

            // 🛡️ 本地开发服务防滞后与 Service Worker 强管辖响应头
            res.setHeader('Service-Worker-Allowed', '/');

            if (isBuildScript || isBuildImage) {
                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (isRevalidatedAsset) {
                res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
            } else {
                // 禁用代码与文档 HTTP 缓存；已受 Service Worker 控制的页面仍可能命中其缓存。
                res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
                res.setHeader('Pragma', 'no-cache');
                res.setHeader('Expires', '0');
            }

            // 仅对非文档类静态资产开放跨域读取；HTML 文档不设置 CORS
            if (!contentType.startsWith('text/html')) {
                res.setHeader('Access-Control-Allow-Origin', '*');
            }

            // 图片沿用同一描述符读完即关闭，快速导航中止响应也不会遗留文件句柄。
            const body = isRevalidatedAsset || isBuildImage
                ? await file.readFile().finally(() => file.close()) : null;
            if (isRevalidatedAsset && body) {
                const tag = '"' + createHash('sha256').update(body).digest('base64url') + '"';
                res.setHeader('ETag', 'W/' + tag);
                const tags = req.headers['if-none-match']?.split(',') ?? [];
                if (tags.some(/** @param {string} value */ value => value.trim() === '*' || value.trim().replace(/^W\//, '') === tag)) {
                    res.writeHead(304);
                    res.end();
                    return;
                }
            }

            // 文本类静态资源可按协商压缩。
            const encoding = isCompressible ? selectCompression(req.headers['accept-encoding'] ?? '') : null;

            const rawStream = body ? Readable.from([body]) : file.createReadStream();
            /** @type {NodeJS.ReadableStream[]} */
            const streams = [rawStream];
            if (encoding) {
                res.setHeader('Content-Encoding', encoding);
                const compress = encoding === 'gzip' ? zlib.createGzip : zlib.createDeflate;
                streams.push(compress({ level: 6 }));
            }
            streams.push(/** @type {any} */ (res));

            streamPiped = true;
            pipeline(streams, err => {
                if (!err) return;
                if (!res.headersSent) {
                    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                    res.end('404 Not Found');
                } else {
                    res.destroy();
                }
            });
        } catch (error) {
            if (asset?.file && !streamPiped) {
                try { await asset.file.close(); } catch {}
            }
            const forbidden = /** @type {NodeJS.ErrnoException} */ (error).code === 'EACCES';
            if (!res.headersSent) res.writeHead(forbidden ? 403 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(forbidden ? '403 Forbidden' : '500 Internal Server Error');
        }
    }

function createStaticServer() {
    if (isHttps && sslConfig) {
        return http2.createSecureServer({ key: sslConfig.key, cert: sslConfig.cert, allowHTTP1: true }, /** @type {any} */ (handleStaticRequest));
    }
    return http.createServer(handleStaticRequest);
}


/** @type {any} */
let activeServer = null;
/** @type {(() => void) | null} */
let watchCleanup = null;
/** @type {import('node:child_process').ChildProcess | null} */
let previewBrowser = null;
/** @type {string | null} */
let previewProfile = null;

function removePreviewProfile() {
    if (!previewProfile) return;
    const target = previewProfile;
    previewProfile = null;
    try { fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }); }
    catch (error) { console.error(`无法清理临时 Chrome 配置目录 ${target}：${error instanceof Error ? error.message : String(error)}`); }
}

function killPreviewBrowser(sig = 'SIGTERM') {
    if (!previewBrowser) return;
    try {
        if (process.platform !== 'win32' && previewBrowser.pid) {
            process.kill(-previewBrowser.pid, /** @type {NodeJS.Signals} */ (sig));
        } else {
            previewBrowser.kill(/** @type {NodeJS.Signals} */ (sig));
        }
    } catch {}
}

/** @param {string} url */
function openIsolatedPreview(url) {
    const chrome = process.env.CHROME_PATH || (process.platform === 'darwin'
        ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
    try {
        previewProfile = fs.mkdtempSync(path.join(process.env.GLASS_TEST_TMPDIR || os.tmpdir(), 'glass-start-preview-'));
        previewBrowser = spawn(chrome, [
            `--user-data-dir=${previewProfile}`,
            ...BASE_CHROME_FLAGS,
            '--disable-domain-reliability',
            '--disable-features=Translate,OptimizationHints,MediaRouter',
            '--metrics-recording-only',
            url
        ], {
            stdio: 'ignore',
            detached: process.platform !== 'win32',
            env: { ...process.env, BREAKPAD_DUMP_LOCATION: previewProfile }
        });
        previewBrowser.once('error', error => console.error(`无法打开独立 Chrome 预览：${error.message}`));
        previewBrowser.once('close', () => {
            killPreviewBrowser('SIGKILL');
            previewBrowser = null;
            removePreviewProfile();
        });
    } catch (error) {
        removePreviewProfile();
        console.error(`无法打开独立 Chrome 预览：${error instanceof Error ? error.message : String(error)}`);
    }
}

let exiting = false;
function cleanupAndExit() {
    if (exiting) return;
    exiting = true;
    if (activeServer) {
        try { activeServer.closeAllConnections?.(); } catch {}
        try { activeServer.close(); } catch {}
        activeServer = null;
    }
    if (watchCleanup) {
        try { watchCleanup(); } catch {}
        watchCleanup = null;
    }
    const browser = previewBrowser;
    if (!browser) {
        removePreviewProfile();
        process.exit(0);
    }
    browser.once('close', () => {
        removePreviewProfile();
        process.exit(0);
    });
    killPreviewBrowser('SIGTERM');
    setTimeout(() => {
        killPreviewBrowser('SIGKILL');
        setTimeout(() => {
            removePreviewProfile();
            process.exit(0);
        }, 100);
    }, 1500).unref();
}
process.once('SIGINT', cleanupAndExit);
process.once('SIGTERM', cleanupAndExit);
process.once('SIGHUP', cleanupAndExit);
process.once('disconnect', cleanupAndExit);
process.on('exit', () => {
    killPreviewBrowser('SIGKILL');
    removePreviewProfile();
});

function getLanIps() {
    const interfaces = os.networkInterfaces();
    const ips = [];
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] || []) {
            if (iface.family === 'IPv4' && !iface.internal && !iface.address.startsWith('127.')) {
                ips.push(iface.address);
            }
        }
    }
    return ips;
}

/** @param {number} requestedPort */
function startListening(requestedPort) {
    const server = activeServer = createStaticServer();

    server.listen(requestedPort, '0.0.0.0', () => {
        const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
        if (enableWatch && !watchCleanup) {
            watchCleanup = startWatch({ label: 'Dev Server', delay: 50 });
        }
        process.send?.(port);

        /** @param {string} host */
        const address = host => {
            const url = `${c.cyan}${protocol}://${host}:${port}/${c.reset}`;
            return sslConfig && !certificateCovers(sslConfig.identity, host)
                ? `${url} ${c.yellow}（证书未覆盖此地址）${c.reset}` : url;
        };
        console.log(`\n${c.cyan}${HR_DOUBLE}${c.reset}`);
        console.log(`${c.bold}${c.cyan}🚀 Glass Start — 本地开发与局域网预览服务 (${protocol.toUpperCase()})${c.reset}`);
        console.log(`${c.cyan}${HR_DOUBLE}${c.reset}\n`);

        console.log(`  💻 ${c.bold}本机访问:${c.reset}    ${address('localhost')}`);
        console.log(`  🔗 ${c.bold}本地回环:${c.reset}    ${address('127.0.0.1')}`);
        if (lanIps.length > 0) {
            console.log(`  📱 ${c.bold}局域网访问:${c.reset}  ${address(lanIps[0])}`);
            if (lanIps.length > 1) {
                console.log(`  🌐 ${c.bold}其它网卡:${c.reset}    ${lanIps.slice(1).map(address).join(', ')}`);
            }
        }
        if (enableWatch) {
            console.log(`  👀 ${c.bold}文件监听:${c.reset}    ${c.green}已开启 (改动后重新构建)${c.reset}`);
        } else {
            console.log(`  👀 ${c.bold}文件监听:${c.reset}    ${c.yellow}已关闭${c.reset}`);
        }
        console.log(`\n${c.gray}─── 💡 快速提示 ${'─'.repeat(LINE_WIDTH - 16)}${c.reset}`);
        if (enableWatch) console.log(`  • 源码修改后自动重新构建 dist/，刷新浏览器即可预览`);
        if (lanIps.length > 0) {
            console.log(isHttps
                ? '  • 局域网设备请使用证书覆盖的地址，并信任签发证书的根 CA'
                : '  • 局域网设备 (手机 / 平板) 连接同一 Wi-Fi 后可访问上述局域网地址');
        }
        console.log(`  • 停止本地服务请按: ${c.yellow}Ctrl + C${c.reset}`);
        console.log(`${c.gray}${HR_DOUBLE}${c.reset}\n`);

        // 仅在服务确已 listen 成功并能接收请求时，才自动唤起浏览器（测试环境下默认静默）
        if (process.env.AUTO_OPEN !== '0' && !process.env.GLASS_TEST_TMPDIR && process.env.NODE_ENV !== 'test') {
            const url = `${protocol}://localhost:${port}/`;
            if (isolatedPreview) {
                openIsolatedPreview(url);
            } else if (process.platform === 'darwin') {
                if (chromePreview) {
                    const appMatch = process.env.CHROME_PATH?.match(/^(.*?\.app)(?:\/|$)/);
                    execFile('open', ['-a', appMatch ? appMatch[1] : 'Google Chrome', url], err => {
                        if (err) execFile('open', [url]);
                    });
                } else {
                    exec(`open "${url}"`);
                }
            } else if (process.platform === 'win32') {
                exec(`start "" "${url}"`);
            } else {
                exec(`xdg-open "${url}"`);
            }
        }
    });

    server.on('error', (/** @type {NodeJS.ErrnoException} */ err) => {
        if (err.code === 'EADDRINUSE' && requestedPort < 65535) {
            console.warn(`  ${c.yellow}⚠️ 端口 ${requestedPort} 已被占用，正在尝试端口 ${requestedPort + 1}...${c.reset}`);
            startListening(requestedPort + 1);
        } else {
            console.error(`\n${c.red}${c.bold}❌ 服务器启动出错:${c.reset}`, err);
            process.exit(1);
        }
    });
}

async function start() {
    if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
        if (testSnapshotDir) throw new Error(`测试构建产物不存在: ${DIST_DIR}`);
        console.log(`\n${c.cyan}📦 未检测到 dist/ 生产产物，正在自动执行首次全量编译...${c.reset}`);
        await runFullBuild();
    }
    startListening(targetPort);
}

if (require.main === module) {
    start().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}

