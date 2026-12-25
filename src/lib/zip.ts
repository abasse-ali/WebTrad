/**
 * ZIP files written and read piece by piece. JSZip holds a whole archive in
 * memory: a library of webtoons is hundreds of megabytes, more than a page
 * may use on a phone. The files are stored as they are (images do not
 * compress); archives made again by another tool (deflated) are read too.
 */

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
/** Names in UTF-8. */
const UTF8 = 0x0800;

/** Little-endian numbers one after the other: [value, bytes]. */
function record(fields: [number, 2 | 4][]): Uint8Array {
  const out = new Uint8Array(fields.reduce((n, f) => n + f[1], 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return out;
}

export class ZipWriter {
  private offset = 0;
  private readonly entries: { name: Uint8Array; crc: number; size: number; offset: number }[] = [];
  private readonly stamp: [number, 2][];

  constructor(
    private readonly write: (piece: Uint8Array) => Promise<void>,
    date = new Date(),
  ) {
    this.stamp = [
      [(date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), 2],
      [((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(), 2],
    ];
  }

  /** Bytes written so far. */
  get size(): number {
    return this.offset;
  }

  private async put(piece: Uint8Array): Promise<void> {
    await this.write(piece);
    this.offset += piece.length;
  }

  async add(path: string, data: Uint8Array): Promise<void> {
    const name = new TextEncoder().encode(path);
    const entry = { name, crc: crc32(data), size: data.length, offset: this.offset };
    this.entries.push(entry);
    await this.put(record([[LOCAL, 4], [20, 2], [UTF8, 2], [0, 2], ...this.stamp, [entry.crc, 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]]));
    await this.put(name);
    await this.put(data);
  }

  /** The list of the files, at the end of the archive. */
  async end(): Promise<void> {
    const start = this.offset;
    for (const e of this.entries) {
      await this.put(
        record([[CENTRAL, 4], [20, 2], [20, 2], [UTF8, 2], [0, 2], ...this.stamp, [e.crc, 4], [e.size, 4], [e.size, 4], [e.name.length, 2], [0, 2], [0, 2], [0, 2], [0, 2], [0, 4], [e.offset, 4]]),
      );
      await this.put(e.name);
    }
    const n = this.entries.length;
    await this.put(record([[END, 4], [0, 2], [0, 2], [n, 2], [n, 2], [this.offset - start, 4], [start, 4], [0, 2]]));
  }
}

export interface ZipEntry {
  path: string;
  size: number;
  read: () => Promise<Uint8Array>;
}

/** The files of an archive, each read only when asked. */
export async function readZip(file: Blob): Promise<ZipEntry[]> {
  const bytes = async (from: number, to: number) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  // The end record is the last thing of the file, before a comment (64 KB at most).
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = await bytes(tailAt, file.size);
  const tailView = new DataView(tail.buffer);
  let end = tail.length - 22;
  while (end >= 0 && tailView.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('NOT_A_ZIP');
  const count = tailView.getUint16(end + 10, true);
  const size = tailView.getUint32(end + 12, true);
  const start = tailView.getUint32(end + 16, true);
  const list = await bytes(start, start + size);
  const view = new DataView(list.buffer);
  const out: ZipEntry[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > list.length || view.getUint32(at, true) !== CENTRAL) throw new Error('DAMAGED_ZIP');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const full = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const path = new TextDecoder().decode(list.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (path.endsWith('/')) continue;
    out.push({
      path,
      size: full,
      read: async () => {
        // The name and the extra field are repeated before the data, not always the same.
        const head = new DataView((await bytes(offset, offset + 30)).buffer);
        const from = offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        let data = await bytes(from, from + packed);
        if (method === 8) {
          const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          data = new Uint8Array(await new Response(stream).arrayBuffer());
        } else if (method !== 0) throw new Error('DAMAGED_ZIP');
        if (data.length !== full || crc32(data) !== crc) throw new Error('DAMAGED_ZIP');
        return data;
      },
    });
  }
  return out;
}
