import { readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

const PNG_HEADER = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const IEND_CHUNK = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);

/** @param {import('node:fs').PathLike} path */
export function pngDimensions(path, checkData = false) {
    const png = readFileSync(path);
    if (png.length < 57 || !png.subarray(0, 8).equals(PNG_HEADER)
        || png.toString('ascii', 12, 16) !== 'IHDR' || !png.subarray(-12).equals(IEND_CHUNK)) {
        throw new Error('Invalid PNG');
    }
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    if (!width || !height) throw new Error('Invalid PNG dimensions');
    if (checkData && width === height && width <= 128) {
        const data = [];
        for (let offset = 8; offset < png.length;) {
            if (offset + 12 > png.length) throw new Error('Truncated PNG chunk');
            const end = offset + 8 + png.readUInt32BE(offset);
            if (end + 4 > png.length || crc32(png.subarray(offset + 4, end)) !== png.readUInt32BE(end)) {
                throw new Error('Invalid PNG chunk');
            }
            if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') data.push(png.subarray(offset + 8, end));
            offset = end + 4;
        }
        // 128² RGBA 16-bit 加滤镜字节和隔行扫描开销仍小于 140 KiB。
        if (!data.length || !inflateSync(Buffer.concat(data), { maxOutputLength: 140 * 1024 }).length) {
            throw new Error('Invalid PNG image data');
        }
    }
    return { width, height };
}

/** @param {string} path */
export function validateIconPng(path) {
    const { width, height } = pngDimensions(path, true);
    if (width !== height || width > 128) throw new Error('Icon must be square and at most 128 px');
}

/**
 * @param {string} type
 * @param {Buffer} data
 */
function pngChunk(type, data) {
    const chunk = Buffer.allocUnsafe(12 + data.length);
    chunk.writeUInt32BE(data.length, 0);
    chunk.write(type, 4, 4, 'ascii');
    data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
    return chunk;
}

/**
 * 将 sips 解码后的 BMP 以整数像素偏移补白为透明正方形 PNG，避免奇数差值居中引发 0.5px 亚像素模糊。
 * @param {Buffer} bmp
 * @param {import('node:fs').PathLike} destPath
 */
export function padBmpToSquarePng(bmp, destPath) {
    if (bmp.length < 54 || bmp.toString('ascii', 0, 2) !== 'BM') throw new Error('Invalid BMP');
    const pixOffset = bmp.readUInt32LE(10);
    const width = bmp.readInt32LE(18);
    const rawHeight = bmp.readInt32LE(22);
    const height = Math.abs(rawHeight);
    const bpp = bmp.readUInt16LE(28);
    if (width <= 0 || height <= 0 || (bpp !== 24 && bpp !== 32)) throw new Error('Unsupported BMP format');

    const topDown = rawHeight < 0;
    const bytesPerPx = bpp / 8;
    const srcStride = Math.ceil((width * bytesPerPx) / 4) * 4;
    if (pixOffset + height * srcStride > bmp.length) throw new Error('Truncated BMP pixel data');

    const side = Math.max(width, height);
    const offsetX = Math.floor((side - width) / 2);
    const offsetY = Math.floor((side - height) / 2);
    const dstStride = 1 + side * 4;
    const scanlines = Buffer.alloc(side * dstStride);

    for (let y = 0; y < height; y++) {
        const srcRow = pixOffset + (topDown ? y : height - 1 - y) * srcStride;
        const dstRow = (offsetY + y) * dstStride + 1 + offsetX * 4;
        for (let x = 0; x < width; x++) {
            const s = srcRow + x * bytesPerPx;
            const d = dstRow + x * 4;
            scanlines[d] = bmp[s + 2];
            scanlines[d + 1] = bmp[s + 1];
            scanlines[d + 2] = bmp[s];
            scanlines[d + 3] = bytesPerPx === 4 ? bmp[s + 3] : 255;
        }
    }

    const ihdr = Buffer.allocUnsafe(13);
    ihdr.writeUInt32BE(side, 0);
    ihdr.writeUInt32BE(side, 4);
    ihdr[8] = 8;
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    writeFileSync(destPath, Buffer.concat([
        PNG_HEADER,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', deflateSync(scanlines)),
        IEND_CHUNK
    ]));
}
