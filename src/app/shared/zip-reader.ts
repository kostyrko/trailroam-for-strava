/**
 * Reads files out of a ZIP without loading the whole archive. A Strava archive also holds every
 * photo and video, so it can be larger than the browser can keep in memory at once.
 */
export interface ZipEntry {
  name: string;
  compressedSize: number;
  method: number;
  headerOffset: number;
}

const END_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_END_SIGNATURE = 0x06064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const NOT_A_ZIP = 'This file is not a readable ZIP.';

async function view(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

/** Lists the files in the archive, in the order the archive stores them. */
export async function listZipEntries(zip: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, zip.size - END_SIZE - MAX_COMMENT);
  const tail = await view(zip, tailStart, zip.size);
  let end = tail.byteLength - END_SIZE;
  while (end >= 0 && tail.getUint32(end, true) !== END_SIGNATURE) end--;
  if (end < 0) throw new Error(NOT_A_ZIP);

  let directorySize = tail.getUint32(end + 12, true);
  let directoryOffset = tail.getUint32(end + 16, true);
  const locator = end - 20;
  if (locator >= 0 && tail.getUint32(locator, true) === ZIP64_LOCATOR_SIGNATURE) {
    const zip64Offset = Number(tail.getBigUint64(locator + 8, true));
    const zip64 = await view(zip, zip64Offset, zip64Offset + 56);
    if (zip64.byteLength < 56 || zip64.getUint32(0, true) !== ZIP64_END_SIGNATURE) {
      throw new Error(NOT_A_ZIP);
    }
    directorySize = Number(zip64.getBigUint64(40, true));
    directoryOffset = Number(zip64.getBigUint64(48, true));
  }

  const directory = await view(zip, directoryOffset, directoryOffset + directorySize);
  const decoder = new TextDecoder();
  const entries: ZipEntry[] = [];
  let at = 0;
  while (at + 46 <= directory.byteLength && directory.getUint32(at, true) === CENTRAL_SIGNATURE) {
    const nameLength = directory.getUint16(at + 28, true);
    const extraLength = directory.getUint16(at + 30, true);
    const commentLength = directory.getUint16(at + 32, true);
    const uncompressedSize = directory.getUint32(at + 24, true);
    let compressedSize = directory.getUint32(at + 20, true);
    let headerOffset = directory.getUint32(at + 42, true);
    const extraStart = at + 46 + nameLength;

    // Sizes and offsets past 4 GB are kept in a ZIP64 extra field, in this fixed order.
    for (let extra = extraStart; extra + 4 <= extraStart + extraLength; ) {
      const id = directory.getUint16(extra, true);
      const size = directory.getUint16(extra + 2, true);
      if (id === 0x0001) {
        let field = extra + 4;
        if (uncompressedSize === 0xffffffff) field += 8;
        if (compressedSize === 0xffffffff) {
          compressedSize = Number(directory.getBigUint64(field, true));
          field += 8;
        }
        if (headerOffset === 0xffffffff) headerOffset = Number(directory.getBigUint64(field, true));
      }
      extra += 4 + size;
    }

    const name = decoder.decode(new Uint8Array(directory.buffer, at + 46, nameLength));
    if (!name.endsWith('/')) {
      entries.push({
        name,
        compressedSize,
        method: directory.getUint16(at + 10, true),
        headerOffset,
      });
    }
    at = extraStart + extraLength + commentLength;
  }
  return entries;
}

export async function readZipEntry(zip: Blob, entry: ZipEntry): Promise<ArrayBuffer> {
  const header = await view(zip, entry.headerOffset, entry.headerOffset + 30);
  if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL_SIGNATURE) {
    throw new Error(NOT_A_ZIP);
  }
  const start =
    entry.headerOffset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const data = await zip.slice(start, start + entry.compressedSize).arrayBuffer();
  if (entry.method === 0) return data;
  if (entry.method === 8) return decompress(data, 'deflate-raw');
  throw new Error('This ZIP uses an unsupported compression method.');
}

export function gunzip(data: ArrayBuffer): Promise<ArrayBuffer> {
  return decompress(data, 'gzip');
}

function decompress(data: ArrayBuffer, format: 'gzip' | 'deflate-raw'): Promise<ArrayBuffer> {
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(new Uint8Array(data));
      controller.close();
    },
  });
  return new Response(source.pipeThrough(new DecompressionStream(format))).arrayBuffer();
}
