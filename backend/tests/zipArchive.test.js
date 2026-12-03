import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { buildZipBuffer } from '../src/services/zipArchive.js';

function parseCentralEntries(zipBuf) {
  const eocdOffset = zipBuf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocdOffset >= 0, 'EOCD signature missing');
  const total = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);

  const items = [];
  let ptr = cdOffset;
  for (let i = 0; i < total; i++) {
    assert.equal(zipBuf.readUInt32LE(ptr), 0x02014b50);
    const compressedSize = zipBuf.readUInt32LE(ptr + 20);
    const uncompressedSize = zipBuf.readUInt32LE(ptr + 24);
    const nameLen = zipBuf.readUInt16LE(ptr + 28);
    const extraLen = zipBuf.readUInt16LE(ptr + 30);
    const commentLen = zipBuf.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);
    const name = zipBuf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');

    assert.equal(zipBuf.readUInt32LE(localHeaderOffset), 0x04034b50);
    const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const inflated = zlib.inflateRawSync(zipBuf.subarray(dataStart, dataStart + compressedSize));
    assert.equal(inflated.length, uncompressedSize);
    items.push({ name, data: inflated });

    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return items;
}

test('buildZipBuffer creates valid deflate archive and deduplicates filenames', () => {
  const zip = buildZipBuffer([
    { name: 'INV-001.pdf', data: Buffer.from('%PDF-1.4 sample 1'), mtime: new Date('2026-12-01T10:00:00Z') },
    { name: 'INV-001.pdf', data: Buffer.from('%PDF-1.4 sample 2') },
    { name: '/folder/INV-002.pdf', data: Buffer.from('%PDF-1.4 sample 3') },
  ]);

  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const entries = parseCentralEntries(zip);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].name, 'INV-001.pdf');
  assert.equal(entries[1].name, 'INV-001-2.pdf');
  assert.equal(entries[2].name, 'folder/INV-002.pdf');
  assert.equal(entries[0].data.toString('utf8'), '%PDF-1.4 sample 1');
  assert.equal(entries[1].data.toString('utf8'), '%PDF-1.4 sample 2');
  assert.equal(entries[2].data.toString('utf8'), '%PDF-1.4 sample 3');
});
