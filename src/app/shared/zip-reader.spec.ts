import JSZip from 'jszip';
import { gunzip, listZipEntries, readZipEntry } from './zip-reader';

const text = (data: ArrayBuffer) => new TextDecoder().decode(data);

async function zip(files: Record<string, string>, comment = ''): Promise<Blob> {
  const archive = new JSZip();
  for (const [name, content] of Object.entries(files)) archive.file(name, content);
  const data = await archive.generateAsync({ type: 'uint8array', compression: 'DEFLATE', comment });
  return new Blob([data as BlobPart]);
}

/** Rewrites a small archive as ZIP64, the format used past 4 GB or 65,535 files. */
async function asZip64(blob: Blob): Promise<Blob> {
  const data = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(data.buffer);
  const end = data.length - 22;
  const size = view.getUint32(end + 12, true);
  const offset = view.getUint32(end + 16, true);
  const extra = new DataView(new ArrayBuffer(56 + 20));
  extra.setUint32(0, 0x06064b50, true);
  extra.setBigUint64(40, BigInt(size), true);
  extra.setBigUint64(48, BigInt(offset), true);
  extra.setUint32(56, 0x07064b50, true);
  extra.setBigUint64(64, BigInt(end), true);
  view.setUint32(end + 12, 0xffffffff, true);
  view.setUint32(end + 16, 0xffffffff, true);
  return new Blob([data.slice(0, end), extra.buffer, data.slice(end)] as BlobPart[]);
}

describe('zip-reader', () => {
  it('lists files without folders and reads their content', async () => {
    const blob = await zip({ 'activities.csv': 'id\n1', 'activities/1.gpx': '<gpx/>'.repeat(50) });
    const entries = await listZipEntries(blob);
    expect(entries.map((e) => e.name)).toEqual(['activities.csv', 'activities/1.gpx']);
    expect(text(await readZipEntry(blob, entries[1]))).toBe('<gpx/>'.repeat(50));
  });

  it('finds the file list behind an archive comment', async () => {
    const blob = await zip({ 'a.txt': 'hello' }, 'A comment');
    const [entry] = await listZipEntries(blob);
    expect(text(await readZipEntry(blob, entry))).toBe('hello');
  });

  it('reads ZIP64 archives', async () => {
    const blob = await asZip64(await zip({ 'a.txt': 'hello' }));
    const [entry] = await listZipEntries(blob);
    expect(text(await readZipEntry(blob, entry))).toBe('hello');
  });

  it('never reads more than the parts it needs', async () => {
    const blob = await zip({ 'a.txt': 'hello', 'media/video.mp4': 'x' });
    const whole = vi.spyOn(blob, 'arrayBuffer');
    const [entry] = await listZipEntries(blob);
    await readZipEntry(blob, entry);
    expect(whole).not.toHaveBeenCalled();
  });

  it('rejects other files', async () => {
    await expect(listZipEntries(new Blob(['not a zip']))).rejects.toThrow('not a readable ZIP');
    await expect(listZipEntries(new Blob([]))).rejects.toThrow('not a readable ZIP');
  });

  it('unpacks gzip', async () => {
    const packed = new Response('track').body!.pipeThrough(new CompressionStream('gzip'));
    expect(text(await gunzip(await new Response(packed).arrayBuffer()))).toBe('track');
  });
});
