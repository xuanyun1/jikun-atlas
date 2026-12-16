'use strict';

const fs = require('node:fs');
const { lz4 } = require('../tools/unityfs.cjs');

function decompress(bytes, expectedSize, flags) {
  if (expectedSize > 256 * 1024 * 1024) throw Error('UnityFS block exceeds read limit');
  const method = flags & 63;
  if (method === 2 || method === 3) return lz4(bytes, expectedSize);
  if (method === 0 && bytes.length === expectedSize) return bytes;
  throw Error(`Unsupported UnityFS compression ${method}`);
}
function readMapBundle(input) {
  const bytes = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  let cursor = 0;
  const string = () => {
    const end = bytes.indexOf(0, cursor);
    if (end < 0 || end - cursor > 256) throw Error('Invalid UnityFS header string');
    const result = bytes.subarray(cursor, end).toString(); cursor = end + 1; return result;
  };
  if (string() !== 'UnityFS') throw Error('Expected UnityFS map bundle');
  const format = bytes.readUInt32BE(cursor); cursor += 4;
  const unityVersion = string(), revision = string();
  const fileSize = Number(bytes.readBigUInt64BE(cursor)); cursor += 8;
  const compressedInfoSize = bytes.readUInt32BE(cursor), infoSize = bytes.readUInt32BE(cursor + 4), flags = bytes.readUInt32BE(cursor + 8); cursor += 12;
  if (fileSize !== bytes.length || format < 6 || format > 7) throw Error('Unsupported UnityFS map header');
  if (format >= 7) cursor = Math.ceil(cursor / 16) * 16;
  const infoOffset = flags & 128 ? bytes.length - compressedInfoSize : cursor;
  const info = decompress(bytes.subarray(infoOffset, infoOffset + compressedInfoSize), infoSize, flags);
  if (!(flags & 128)) cursor += compressedInfoSize;
  if (flags & 512) cursor = Math.ceil(cursor / 16) * 16;
  let position = 16;
  const blockCount = info.readUInt32BE(position); position += 4;
  if (blockCount > 100000) throw Error('Invalid UnityFS block count');
  const blocks = [];
  let total = 0;
  for (let index = 0; index < blockCount; index++) {
    const size = info.readUInt32BE(position), compressedSize = info.readUInt32BE(position + 4), blockFlags = info.readUInt16BE(position + 8); position += 10;
    blocks.push({ size, compressedSize, flags: blockFlags }); total += size;
  }
  if (total > 512 * 1024 * 1024) throw Error('UnityFS map data exceeds read limit');
  const nodeCount = info.readUInt32BE(position); position += 4;
  if (nodeCount > 10000) throw Error('Invalid UnityFS node count');
  const nodes = [];
  for (let index = 0; index < nodeCount; index++) {
    const offset = Number(info.readBigUInt64BE(position)), size = Number(info.readBigUInt64BE(position + 8)), nodeFlags = info.readUInt32BE(position + 16); position += 20;
    const end = info.indexOf(0, position);
    if (end < 0 || offset + size > total) throw Error('Invalid UnityFS node');
    const name = info.subarray(position, end).toString(); position = end + 1;
    nodes.push({ offset, size, flags: nodeFlags, name });
  }
  const chunks = [];
  for (const block of blocks) {
    if (cursor + block.compressedSize > bytes.length) throw Error('Truncated UnityFS block');
    chunks.push(decompress(bytes.subarray(cursor, cursor + block.compressedSize), block.size, block.flags)); cursor += block.compressedSize;
  }
  return { format, unityVersion, revision, nodes, data: Buffer.concat(chunks, total) };
}
module.exports = { readMapBundle };
