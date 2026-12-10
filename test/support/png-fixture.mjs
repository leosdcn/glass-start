/** 运行期生成确定性 PNG 测试图；需要真实解码的浏览器用例不必在仓库保存大图。 */
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/**
 * @param {string} type
 * @param {Buffer} data
 */
function chunk(type, data) {
    const head = Buffer.allocUnsafe(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 4, 'ascii');
    const tail = Buffer.allocUnsafe(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, tail]);
}

/**
 * 写入一张 RGB 渐变 PNG，像素尺寸由调用方决定。
 * @param {string} path
 * @param {number} width
 * @param {number} height
 */
export function writeTestPng(path, width, height) {
    const stride = width * 3 + 1;
    const raw = Buffer.allocUnsafe(stride * height);
    for (let y = 0; y < height; y++) {
        const row = y * stride;
        raw[row] = 0; // filter: none
        for (let x = 0; x < width; x++) {
            const at = row + 1 + x * 3;
            raw[at] = x % 256;
            raw[at + 1] = y % 256;
            raw[at + 2] = (x + y) % 256;
        }
    }
    const ihdr = Buffer.alloc(13); // 压缩方法、过滤方法、隔行扫描必须为 0
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    writeFileSync(path, Buffer.concat([
        SIGNATURE,
        chunk('IHDR', ihdr),
        chunk('IDAT', deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0))
    ]));
}
