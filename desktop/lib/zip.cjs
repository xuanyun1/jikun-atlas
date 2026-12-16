'use strict';

// Reads selected APK entries in place. No extraction, source writes, or shell tools.
const fs = require('node:fs');
const zlib = require('node:zlib');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
function readAt(fd, offset, length) {
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0) throw Error('Invalid ZIP range');
  const buffer = Buffer.alloc(length);
  for (let done = 0; done < length;) {
    const count = fs.readSync(fd, buffer, done, length - done, offset + done);
    if (!count) throw Error('Truncated ZIP file');
    done += count;
  }
  return buffer;
}
class ZipReader {
  constructor(input) {
    if (input && typeof input === 'object' && Number.isSafeInteger(input.size) && input.size >= 0 && typeof input.read === 'function') {
      // Borrowed readers remain owned by the caller (e.g. an ext4 file in VDI).
      this.size = input.size;
      this.readAt = (offset, length) => {
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > this.size) throw Error('Invalid ZIP reader range');
        const result = input.read(offset, length);
        if (!Buffer.isBuffer(result) || result.length !== length) throw Error('Truncated ZIP reader result');
        return result;
      };
    } else {
      this.fd = fs.openSync(input, 'r');
      this.size = fs.fstatSync(this.fd).size;
      this.readAt = (offset, length) => readAt(this.fd, offset, length);
    }
    try {
      const tailLength = Math.min(this.size, 65557);
      const tail = this.readAt(this.size - tailLength, tailLength);
      let end = -1;
      for (let i = tail.length - 22; i >= 0; i--) {
        if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) { end = i; break; }
      }
      if (end < 0) throw Error('ZIP central directory not found');
      if (tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6)) throw Error('Multi-disk ZIP is unsupported');
      const count = tail.readUInt16LE(end + 10), directorySize = tail.readUInt32LE(end + 12), directoryOffset = tail.readUInt32LE(end + 16);
      if (count === 65535 || directorySize === 0xffffffff || directoryOffset === 0xffffffff) throw Error('ZIP64 is unsupported');
      if (directoryOffset + directorySize > this.size || directorySize > 64 * 1024 * 1024) throw Error('Invalid ZIP directory range');
      const directory = this.readAt(directoryOffset, directorySize);
      this.entries = new Map();
      let position = 0;
      for (let index = 0; index < count; index++) {
        if (position + 46 > directory.length || directory.readUInt32LE(position) !== 0x02014b50) throw Error('Invalid ZIP central entry');
        const nameLength = directory.readUInt16LE(position + 28), extraLength = directory.readUInt16LE(position + 30), commentLength = directory.readUInt16LE(position + 32);
        if (position + 46 + nameLength + extraLength + commentLength > directory.length) throw Error('Truncated ZIP entry');
        const entry = {
          name: directory.subarray(position + 46, position + 46 + nameLength).toString('utf8'),
          flags: directory.readUInt16LE(position + 8), method: directory.readUInt16LE(position + 10),
          crc: directory.readUInt32LE(position + 16), compressedSize: directory.readUInt32LE(position + 20),
          size: directory.readUInt32LE(position + 24), offset: directory.readUInt32LE(position + 42),
        };
        this.entries.set(entry.name, entry);
        position += 46 + nameLength + extraLength + commentLength;
      }
    } catch (error) { this.close(); throw error; }
  }
  list() { return [...this.entries.values()].map(entry => ({ ...entry })); }
  read(name, { maxBytes = 256 * 1024 * 1024, verifyCrc = true } = {}) {
    const entry = this.entries.get(name);
    if (!entry) throw Error(`APK 内未找到 ${name}`);
    if (entry.flags & 1) throw Error('Encrypted ZIP entry is unsupported');
    if (entry.size > maxBytes || entry.compressedSize > maxBytes) throw Error('ZIP entry exceeds read limit');
    const local = this.readAt(entry.offset, 30);
    if (local.readUInt32LE(0) !== 0x04034b50) throw Error('Invalid ZIP local entry');
    const offset = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    if (offset + entry.compressedSize > this.size) throw Error('ZIP entry outside file');
    const compressed = this.readAt(offset, entry.compressedSize);
    let bytes;
    if (entry.method === 0) bytes = compressed;
    else if (entry.method === 8) bytes = zlib.inflateRawSync(compressed, { maxOutputLength: maxBytes });
    else throw Error(`Unsupported ZIP compression ${entry.method}`);
    if (bytes.length !== entry.size) throw Error('ZIP uncompressed length mismatch');
    if (verifyCrc && crc32(bytes) !== entry.crc) throw Error('ZIP CRC mismatch');
    return bytes;
  }
  close() { if (this.fd !== undefined) { fs.closeSync(this.fd); this.fd = undefined; } }
}
function readZipEntry(filePath, name, options) {
  const reader = new ZipReader(filePath);
  try { return reader.read(name, options); } finally { reader.close(); }
}
function listZipEntries(filePath) {
  const reader = new ZipReader(filePath);
  try { return reader.list(); } finally { reader.close(); }
}
module.exports = { ZipReader, readZipEntry, listZipEntries, crc32 };
