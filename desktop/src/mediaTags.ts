import { open, type FileHandle } from 'node:fs/promises';

export interface MediaFileTags {
  title: string | null;
  artist: string | null;
  album: string | null;
  durationSec: number;
  hasCover: boolean;
}

export interface EmbeddedCover {
  bytes: Buffer;
  mime: string;
}

const MAX_METADATA_CHUNK = 16 * 1024 * 1024;
const EMPTY_TAGS: MediaFileTags = { title: null, artist: null, album: null, durationSec: 0, hasCover: false };

async function readRange(handle: FileHandle, offset: number, length: number): Promise<Buffer> {
  const buf = Buffer.allocUnsafe(length);
  const { bytesRead } = await handle.read(buf, 0, length, offset);
  return buf.subarray(0, bytesRead);
}

// ── FLAC ──────────────────────────────────────────────────────────────────────

function parseVorbisComment(payload: Buffer): { title: string | null; artist: string | null; album: string | null } {
  let title: string | null = null;
  let artist: string | null = null;
  let album: string | null = null;
  if (payload.byteLength < 8) return { title, artist, album };

  const vendorLen = payload.readUInt32LE(0);
  let pos = 4 + vendorLen;
  if (pos + 4 > payload.byteLength) return { title, artist, album };
  const count = payload.readUInt32LE(pos);
  pos += 4;

  for (let i = 0; i < count && pos + 4 <= payload.byteLength; i++) {
    const len = payload.readUInt32LE(pos);
    pos += 4;
    if (pos + len > payload.byteLength) break;
    const raw = payload.toString('utf8', pos, pos + len);
    pos += len;
    const eq = raw.indexOf('=');
    if (eq <= 0) continue;
    const key = raw.slice(0, eq).toUpperCase();
    const val = raw.slice(eq + 1).trim();
    if (!val) continue;
    if (key === 'TITLE' && !title) title = val;
    else if (key === 'ARTIST' && !artist) artist = val;
    else if (key === 'ALBUM' && !album) album = val;
  }
  return { title, artist, album };
}

function parseFlacPicture(payload: Buffer): EmbeddedCover | null {
  if (payload.byteLength < 32) return null;
  let pos = 4; // skip pictureType
  const mimeLen = payload.readUInt32BE(pos);
  pos += 4;
  if (pos + mimeLen + 20 > payload.byteLength) return null;
  const mime = payload.toString('ascii', pos, pos + mimeLen) || 'image/jpeg';
  pos += mimeLen;
  const descLen = payload.readUInt32BE(pos);
  pos += 4 + descLen + 16; // desc + width/height/depth/colors
  if (pos + 4 > payload.byteLength) return null;
  const dataLen = payload.readUInt32BE(pos);
  pos += 4;
  if (pos + dataLen > payload.byteLength || dataLen === 0) return null;
  return { bytes: payload.subarray(pos, pos + dataLen), mime };
}

async function readFlac(handle: FileHandle, wantCover: boolean): Promise<{ tags: MediaFileTags; cover: EmbeddedCover | null }> {
  const tags: MediaFileTags = { ...EMPTY_TAGS };
  let cover: EmbeddedCover | null = null;
  let pos = 4;

  for (;;) {
    const hdr = await readRange(handle, pos, 4);
    if (hdr.byteLength < 4) break;
    const last = (hdr[0]! & 0x80) !== 0;
    const type = hdr[0]! & 0x7f;
    const len = (hdr[1]! << 16) | (hdr[2]! << 8) | hdr[3]!;
    pos += 4;

    if (len > MAX_METADATA_CHUNK) break;
    if (type === 0 && len >= 18) {
      const si = await readRange(handle, pos, 18);
      if (si.byteLength >= 18) {
        const rate = (si[10]! << 12) | (si[11]! << 4) | (si[12]! >> 4);
        const totalHi = si[13]! & 0x0f;
        const totalLo = si.readUInt32BE(14);
        const totalSamples = totalHi * 0x1_0000_0000 + totalLo;
        if (rate > 0 && totalSamples > 0) tags.durationSec = Math.round(totalSamples / rate);
      }
    } else if (type === 4) {
      const vc = parseVorbisComment(await readRange(handle, pos, len));
      tags.title ??= vc.title;
      tags.artist ??= vc.artist;
      tags.album ??= vc.album;
    } else if (type === 6) {
      tags.hasCover = true;
      if (wantCover && !cover) {
        cover = parseFlacPicture(await readRange(handle, pos, len));
      }
    }

    pos += len;
    if (last) break;
  }

  return { tags, cover };
}

// ── MP4 / M4A ─────────────────────────────────────────────────────────────────

interface BoxSpan {
  type: string;
  offset: number;
  content: number;
  end: number;
}

function scanChildBoxes(buf: Buffer, start: number, end: number): BoxSpan[] {
  const out: BoxSpan[] = [];
  let pos = start;
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let header = 8;
    if (size === 1) {
      if (pos + 16 > end) break;
      const hi = buf.readUInt32BE(pos + 8);
      const lo = buf.readUInt32BE(pos + 12);
      size = hi * 0x1_0000_0000 + lo;
      header = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < header || pos + size > end) break;
    out.push({ type, offset: pos, content: pos + header, end: pos + size });
    pos += size;
  }
  return out;
}

async function findTopLevelBox(handle: FileHandle, fileSize: number, targetType: string): Promise<BoxSpan | null> {
  let pos = 0;
  while (pos + 8 <= fileSize) {
    const hdr = await readRange(handle, pos, 16);
    if (hdr.byteLength < 8) break;
    let size = hdr.readUInt32BE(0);
    const type = hdr.toString('latin1', 4, 8);
    let header = 8;
    if (size === 1) {
      if (hdr.byteLength < 16) break;
      size = hdr.readUInt32BE(8) * 0x1_0000_0000 + hdr.readUInt32BE(12);
      header = 16;
    } else if (size === 0) {
      size = fileSize - pos;
    }
    if (size < header || pos + size > fileSize) break;
    if (type === targetType) {
      return { type, offset: pos, content: pos + header, end: pos + size };
    }
    pos += size;
  }
  return null;
}

function parseMvhdDuration(buf: Buffer, content: number, end: number): number {
  if (content + 20 > end) return 0;
  const version = buf[content]!;
  if (version === 1) {
    if (content + 32 > end) return 0;
    const timescale = buf.readUInt32BE(content + 20);
    const hi = buf.readUInt32BE(content + 24);
    const lo = buf.readUInt32BE(content + 28);
    const duration = hi * 0x1_0000_0000 + lo;
    return timescale > 0 && duration > 0 ? Math.round(duration / timescale) : 0;
  }
  const timescale = buf.readUInt32BE(content + 12);
  const duration = buf.readUInt32BE(content + 16);
  return timescale > 0 && duration > 0 ? Math.round(duration / timescale) : 0;
}

async function readMp4(
  handle: FileHandle,
  fileSize: number,
  wantCover: boolean,
): Promise<{ tags: MediaFileTags; cover: EmbeddedCover | null }> {
  const tags: MediaFileTags = { ...EMPTY_TAGS };
  let cover: EmbeddedCover | null = null;
  const moovSpan = await findTopLevelBox(handle, fileSize, 'moov');
  if (!moovSpan || moovSpan.end - moovSpan.offset > MAX_METADATA_CHUNK) return { tags, cover };

  const moovBuf = await readRange(handle, moovSpan.content, moovSpan.end - moovSpan.content);
  const children = scanChildBoxes(moovBuf, 0, moovBuf.byteLength);

  const mvhd = children.find((b) => b.type === 'mvhd');
  if (mvhd) tags.durationSec = parseMvhdDuration(moovBuf, mvhd.content, mvhd.end);

  const udta = children.find((b) => b.type === 'udta');
  if (!udta) return { tags, cover };
  const meta = scanChildBoxes(moovBuf, udta.content, udta.end).find((b) => b.type === 'meta');
  if (!meta || meta.content + 4 > meta.end) return { tags, cover };
  const ilst = scanChildBoxes(moovBuf, meta.content + 4, meta.end).find((b) => b.type === 'ilst');
  if (!ilst) return { tags, cover };

  for (const item of scanChildBoxes(moovBuf, ilst.content, ilst.end)) {
    const data = scanChildBoxes(moovBuf, item.content, item.end).find((b) => b.type === 'data');
    if (!data || data.content + 8 > data.end) continue;
    const typeFlag = moovBuf.readUInt32BE(data.content) & 0x00ffffff;
    const payload = moovBuf.subarray(data.content + 8, data.end);
    if (!payload.byteLength) continue;

    if (item.type === 'covr') {
      tags.hasCover = true;
      if (wantCover && !cover) {
        const mime = typeFlag === 14 ? 'image/png' : 'image/jpeg';
        cover = { bytes: Buffer.from(payload), mime };
      }
      continue;
    }

    if (typeFlag === 1 || typeFlag === 0) {
      const value = payload.toString('utf8').replace(/\0+$/, '').trim();
      if (!value) continue;
      if (item.type === '©nam' && !tags.title) tags.title = value;
      else if (item.type === '©ART' && !tags.artist) tags.artist = value;
      else if (item.type === '©alb' && !tags.album) tags.album = value;
    }
  }

  return { tags, cover };
}

// ── MP3 (ID3v2) ───────────────────────────────────────────────────────────────

function readSyncsafeU32(buf: Buffer, at: number): number {
  return (
    ((buf[at]! & 0x7f) << 21) |
    ((buf[at + 1]! & 0x7f) << 14) |
    ((buf[at + 2]! & 0x7f) << 7) |
    (buf[at + 3]! & 0x7f)
  );
}

function decodeId3Text(encoding: number, payload: Buffer): string {
  if (!payload.byteLength) return '';
  let text = '';
  if (encoding === 0) {
    text = payload.toString('latin1');
  } else if (encoding === 1) {
    if (payload.byteLength >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
      const swapped = Buffer.from(payload.subarray(2));
      for (let i = 0; i + 1 < swapped.byteLength; i += 2) {
        const tmp = swapped[i]!;
        swapped[i] = swapped[i + 1]!;
        swapped[i + 1] = tmp;
      }
      text = swapped.toString('utf16le');
    } else if (payload.byteLength >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
      text = payload.subarray(2).toString('utf16le');
    } else {
      text = payload.toString('utf16le');
    }
  } else if (encoding === 2) {
    const swapped = Buffer.from(payload);
    for (let i = 0; i + 1 < swapped.byteLength; i += 2) {
      const tmp = swapped[i]!;
      swapped[i] = swapped[i + 1]!;
      swapped[i + 1] = tmp;
    }
    text = swapped.toString('utf16le');
  } else {
    text = payload.toString('utf8');
  }
  return text.replace(/\0+$/, '').trim();
}

function parseId3Apic(payload: Buffer): EmbeddedCover | null {
  if (payload.byteLength < 4) return null;
  const encoding = payload[0]!;
  const mimeEnd = payload.indexOf(0, 1);
  if (mimeEnd <= 1 || mimeEnd + 2 >= payload.byteLength) return null;
  const mime = payload.toString('latin1', 1, mimeEnd) || 'image/jpeg';
  let pos = mimeEnd + 2; // skip null terminator + pictureType
  if (encoding === 1 || encoding === 2) {
    while (pos + 1 < payload.byteLength && !(payload[pos] === 0 && payload[pos + 1] === 0)) {
      pos += 2;
    }
    pos += 2;
  } else {
    const descEnd = payload.indexOf(0, pos);
    if (descEnd < 0) return null;
    pos = descEnd + 1;
  }
  if (pos >= payload.byteLength) return null;
  return { bytes: Buffer.from(payload.subarray(pos)), mime };
}

async function readMp3(
  handle: FileHandle,
  fileSize: number,
  wantCover: boolean,
): Promise<{ tags: MediaFileTags; cover: EmbeddedCover | null }> {
  const tags: MediaFileTags = { ...EMPTY_TAGS };
  let cover: EmbeddedCover | null = null;
  let audioStart = 0;
  const header = await readRange(handle, 0, 10);
  if (header.byteLength >= 10 && header.subarray(0, 3).toString('ascii') === 'ID3') {
    const version = header[3]!;
    const flags = header[5]!;
    const tagSize = readSyncsafeU32(header, 6);
    if (version < 3 || tagSize <= 0 || tagSize > MAX_METADATA_CHUNK || 10 + tagSize > fileSize) {
      return { tags, cover };
    }
    audioStart = 10 + tagSize + (flags & 0x10 ? 10 : 0);

    const body = await readRange(handle, 10, tagSize);
    let pos = 0;
    if (flags & 0x40 && body.byteLength >= 4) {
      const extSize = version === 4 ? readSyncsafeU32(body, 0) : body.readUInt32BE(0);
      pos += version === 4 ? extSize : 4 + extSize;
    }

    while (pos + 10 <= body.byteLength) {
      const frameId = body.toString('ascii', pos, pos + 4);
      if (frameId === '\0\0\0\0' || !/^[A-Z0-9]{4}$/.test(frameId)) break;
      const frameSize = version === 4 ? readSyncsafeU32(body, pos + 4) : body.readUInt32BE(pos + 4);
      pos += 10;
      if (frameSize <= 0 || pos + frameSize > body.byteLength) break;
      const frameData = body.subarray(pos, pos + frameSize);
      pos += frameSize;

      if (frameId === 'TIT2' || frameId === 'TPE1' || frameId === 'TALB' || frameId === 'TLEN') {
        const value = decodeId3Text(frameData[0]!, frameData.subarray(1));
        if (!value) continue;
        if (frameId === 'TIT2' && !tags.title) tags.title = value;
        else if (frameId === 'TPE1' && !tags.artist) tags.artist = value;
        else if (frameId === 'TALB' && !tags.album) tags.album = value;
        else if (frameId === 'TLEN' && tags.durationSec === 0) {
          const ms = Number.parseInt(value, 10);
          if (Number.isFinite(ms) && ms > 0) tags.durationSec = Math.round(ms / 1000);
        }
      } else if (frameId === 'APIC') {
        tags.hasCover = true;
        if (wantCover && !cover) {
          cover = parseId3Apic(frameData);
        }
      }
    }
  } else if (header.byteLength < 4 || header[0] !== 0xff || (header[1]! & 0xe0) !== 0xe0) {
    return { tags, cover };
  }

  // Fallback: estimate duration from the first MPEG1 Layer III frame header (Xing VBR or CBR bitrate).
  if (tags.durationSec === 0) {
    const audioBytes = Math.max(0, fileSize - audioStart);
    const probe = await readRange(handle, audioStart, Math.min(256, audioBytes));
    const mp3Bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
    const mp3Rates = [44100, 48000, 32000, 0];
    for (let i = 0; i + 4 <= probe.byteLength; i++) {
      if (probe[i] === 0xff && (probe[i + 1]! & 0xe0) === 0xe0) {
        const versionBits = (probe[i + 1]! >>> 3) & 0x03;
        const layerBits = (probe[i + 1]! >>> 1) & 0x03;
        const brIdx = (probe[i + 2]! >>> 4) & 0x0f;
        const srIdx = (probe[i + 2]! >>> 2) & 0x03;
        const channelMode = (probe[i + 3]! >>> 6) & 0x03;
        const sampleRate = versionBits === 3 ? mp3Rates[srIdx]! : 0;
        const xingOffset = i + 4 + (channelMode === 3 ? 17 : 32);
        if (sampleRate > 0 && xingOffset + 12 <= probe.byteLength) {
          const marker = probe.subarray(xingOffset, xingOffset + 4).toString('ascii');
          if (marker === 'Xing' || marker === 'Info') {
            const xingFlags = probe.readUInt32BE(xingOffset + 4);
            if (xingFlags & 0x01) {
              const frames = probe.readUInt32BE(xingOffset + 8);
              if (frames > 0) tags.durationSec = Math.round((frames * 1152) / sampleRate);
            }
          }
        }
        if (tags.durationSec === 0 && versionBits === 3 && layerBits === 1) {
          const kbps = mp3Bitrates[brIdx]!;
          if (kbps > 0 && audioBytes > 0) {
            tags.durationSec = Math.round((audioBytes * 8) / (kbps * 1000));
          }
        }
        break;
      }
    }
  }

  return { tags, cover };
}

async function inspectFile(
  filePath: string,
  wantCover: boolean,
): Promise<{ tags: MediaFileTags; cover: EmbeddedCover | null }> {
  const handle = await open(filePath, 'r');
  try {
    const stats = await handle.stat();
    const head = await readRange(handle, 0, 12);
    if (head.byteLength < 8) return { tags: { ...EMPTY_TAGS }, cover: null };

    if (head.subarray(0, 4).toString('ascii') === 'fLaC') {
      return await readFlac(handle, wantCover);
    }
    if (head.subarray(4, 8).toString('ascii') === 'ftyp') {
      return await readMp4(handle, stats.size, wantCover);
    }
    if (head.subarray(0, 3).toString('ascii') === 'ID3' || (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0)) {
      return await readMp3(handle, stats.size, wantCover);
    }
    return { tags: { ...EMPTY_TAGS }, cover: null };
  } catch {
    return { tags: { ...EMPTY_TAGS }, cover: null };
  } finally {
    await handle.close();
  }
}

/** Reads embedded metadata tags, duration, and cover presence directly from a downloaded file. */
export async function readMediaTags(filePath: string): Promise<MediaFileTags> {
  return (await inspectFile(filePath, false)).tags;
}

/** Extracts the embedded front-cover image from a downloaded FLAC or M4A file. */
export async function readEmbeddedCover(filePath: string): Promise<EmbeddedCover | null> {
  return (await inspectFile(filePath, true)).cover;
}
