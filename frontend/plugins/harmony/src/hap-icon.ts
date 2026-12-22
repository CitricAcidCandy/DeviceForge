import { inflateSync, strFromU8 } from 'fflate';
import type { DeviceRef, HostContext } from '@deviceforge/plugin-sdk';
import type { AppList } from '@deviceforge/business-kit/device';
import type { ScreenAppIconProvider } from '@deviceforge/devices/model';

const MAX_ENTRY_BYTES = 512 * 1024;
const MAX_ENTRIES = 20_000;
const EOCD_SEARCH_BYTES = 65_557;
const decoder = new TextDecoder();

interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly localHeaderOffset: number;
}

/**
 * 仅通过 Blob.slice() 按需读取 ZIP 中央目录和目标小文件，避免大型游戏 HAP 调用 arrayBuffer() 导致浏览器 OOM。
 */
export async function readZipEntries(blob: Blob, signal?: AbortSignal): Promise<ZipEntry[]> {
  signal?.throwIfAborted();
  const size = blob.size;
  if (size < 22) return [];
  const tailStart = Math.max(0, size - EOCD_SEARCH_BYTES);
  const tail = new Uint8Array(await blob.slice(tailStart, size).arrayBuffer());
  signal?.throwIfAborted();
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const entryCount = view.getUint16(eocd + 10, true);
  let cdSize = view.getUint32(eocd + 12, true);
  let cdOffset = view.getUint32(eocd + 16, true);
  // ZIP64 兼容：若出现 0xffffffff / 0xffff 占位，读取 ZIP64 locator 与 EOCD64。
  if ((cdOffset === 0xffffffff || cdSize === 0xffffffff || entryCount === 0xffff) && eocd >= 20) {
    if (view.getUint32(eocd - 20, true) === 0x07064b50) {
      const eocd64Pos = Number(view.getBigUint64(eocd - 12, true));
      if (eocd64Pos >= 0 && eocd64Pos + 56 <= size) {
        const z64 = new DataView(await blob.slice(eocd64Pos, eocd64Pos + 56).arrayBuffer());
        signal?.throwIfAborted();
        if (z64.getUint32(0, true) === 0x06064b50) {
          const total64 = Number(z64.getBigUint64(32, true));
          const cdSize64 = Number(z64.getBigUint64(40, true));
          const cdOffset64 = Number(z64.getBigUint64(48, true));
          if (total64 > MAX_ENTRIES || cdSize64 > 64 * 1024 * 1024 || cdOffset64 + cdSize64 > size) return [];
          return parseCentralDirectory(blob, cdOffset64, cdSize64, total64, signal);
        }
      }
    }
    return [];
  }
  if (entryCount > MAX_ENTRIES || cdSize > 64 * 1024 * 1024 || cdOffset + cdSize > size) return [];
  return parseCentralDirectory(blob, cdOffset, cdSize, entryCount, signal);
}

async function parseCentralDirectory(
  blob: Blob,
  offset: number,
  length: number,
  expectedCount: number,
  signal?: AbortSignal,
): Promise<ZipEntry[]> {
  const buffer = new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
  signal?.throwIfAborted();
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const entries: ZipEntry[] = [];
  let pos = 0;
  for (let i = 0; i < expectedCount && pos + 46 <= buffer.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    let compressedSize = view.getUint32(pos + 20, true);
    let uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    let localHeaderOffset = view.getUint32(pos + 42, true);
    const next = pos + 46 + nameLen + extraLen + commentLen;
    if (next > buffer.length) break;
    const name = decoder.decode(buffer.subarray(pos + 46, pos + 46 + nameLen));
    if (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      let extraPos = pos + 46 + nameLen;
      const extraEnd = extraPos + extraLen;
      while (extraPos + 4 <= extraEnd) {
        const tag = view.getUint16(extraPos, true);
        const size = view.getUint16(extraPos + 2, true);
        const dataPos = extraPos + 4;
        if (dataPos + size > extraEnd) break;
        if (tag === 0x0001) {
          let cursor = dataPos;
          if (uncompressedSize === 0xffffffff && cursor + 8 <= dataPos + size) {
            uncompressedSize = Number(view.getBigUint64(cursor, true));
            cursor += 8;
          }
          if (compressedSize === 0xffffffff && cursor + 8 <= dataPos + size) {
            compressedSize = Number(view.getBigUint64(cursor, true));
            cursor += 8;
          }
          if (localHeaderOffset === 0xffffffff && cursor + 8 <= dataPos + size) {
            localHeaderOffset = Number(view.getBigUint64(cursor, true));
          }
          break;
        }
        extraPos = dataPos + size;
      }
    }
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    pos = next;
  }
  return entries;
}

async function readZipEntry(blob: Blob, entry: ZipEntry, signal?: AbortSignal): Promise<Uint8Array | undefined> {
  if (!entry.uncompressedSize || entry.uncompressedSize > MAX_ENTRY_BYTES) return undefined;
  if (entry.compressedSize > MAX_ENTRY_BYTES) return undefined;
  if (entry.method !== 0 && entry.method !== 8) return undefined;
  const headerStart = entry.localHeaderOffset;
  if (headerStart < 0 || headerStart + 30 > blob.size) return undefined;
  const header = new DataView(await blob.slice(headerStart, headerStart + 30).arrayBuffer());
  signal?.throwIfAborted();
  if (header.getUint32(0, true) !== 0x04034b50) return undefined;
  const nameLen = header.getUint16(26, true);
  const extraLen = header.getUint16(28, true);
  const dataStart = headerStart + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > blob.size) return undefined;
  const payload = new Uint8Array(await blob.slice(dataStart, dataEnd).arrayBuffer());
  signal?.throwIfAborted();
  if (entry.method === 0) {
    return payload.length === entry.uncompressedSize ? payload : undefined;
  }
  const inflated = inflateSync(payload, { out: new Uint8Array(entry.uncompressedSize) });
  return inflated.length === entry.uncompressedSize ? inflated : undefined;
}

function mediaName(ref: unknown): string | null {
  if (typeof ref !== 'string') return null;
  const parts = ref.split('$media:');
  if (parts.length !== 2) return null;
  const name = parts[1];
  return name && /^[a-zA-Z0-9_]+$/.test(name) ? name : null;
}

function imageDataUri(bytes: Uint8Array): string | null {
  const format = bytes[0] === 137 && bytes[1] === 80 ? 'png'
    : bytes[0] === 255 && bytes[1] === 216 ? 'jpeg'
      : bytes.length >= 12 && strFromU8(bytes.subarray(8, 12)) === 'WEBP' ? 'webp' : null;
  if (!format) return null;
  let raw = '';
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return 'data:image/' + format + ';base64,' + btoa(raw);
}

function findMediaEntry(entries: readonly ZipEntry[], name: string, exts: readonly string[]): ZipEntry | undefined {
  const matches = entries.filter(entry =>
    entry.name.startsWith('resources/') && exts.some(ext => entry.name.endsWith('/media/' + name + '.' + ext)));
  // 优先通用 base/media 或高密度图标，避免随意选到低分辨率缩略图。
  return matches.find(entry => entry.name.startsWith('resources/base/media/'))
    ?? matches.find(entry => entry.name.includes('/xhdpi/'))
    ?? matches[0];
}

async function resolveIconFromMedia(
  blob: Blob,
  entries: readonly ZipEntry[],
  name: string,
  signal?: AbortSignal,
  depth = 0,
): Promise<string | undefined> {
  if (depth > 2) return undefined;
  const raster = findMediaEntry(entries, name, ['png', 'webp', 'jpg', 'jpeg']);
  if (raster) {
    const bytes = await readZipEntry(blob, raster, signal);
    const uri = bytes ? imageDataUri(bytes) : null;
    if (uri) return uri;
  }
  // 兼容 HarmonyOS 分层图标 JSON（layered-image: { foreground, background }）。
  const descriptor = findMediaEntry(entries, name, ['json']);
  if (!descriptor) return undefined;
  const raw = await readZipEntry(blob, descriptor, signal);
  if (!raw) return undefined;
  const parsed = JSON.parse(strFromU8(raw)) as { layeredImage?: { foreground?: unknown; background?: unknown } };
  const layered = parsed?.layeredImage;
  if (!layered) return undefined;
  const fgName = mediaName(layered.foreground);
  if (fgName) {
    const fg = await resolveIconFromMedia(blob, entries, fgName, signal, depth + 1);
    if (fg) return fg;
  }
  const bgName = mediaName(layered.background);
  if (bgName) {
    return resolveIconFromMedia(blob, entries, bgName, signal, depth + 1);
  }
  return undefined;
}

/** 从 HAP/Blob 中解析应用图标；不读取整包到内存，也不请求任何外部图标服务。 */
export async function readHapIconFromBlob(blob: Blob, signal?: AbortSignal): Promise<{ id: string; icon: string } | undefined> {
  const entries = await readZipEntries(blob, signal);
  const manifestEntry = entries.find(entry => entry.name === 'module.json');
  if (!manifestEntry) return undefined;
  const manifestBytes = await readZipEntry(blob, manifestEntry, signal);
  if (!manifestBytes) return undefined;
  const manifest = JSON.parse(strFromU8(manifestBytes)) as {
    app?: { bundleName?: unknown; icon?: unknown };
    module?: { abilities?: readonly { icon?: unknown }[] };
  };
  const id = manifest.app?.bundleName;
  if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_.]{1,199}$/.test(id)) return undefined;
  const candidates: string[] = [];
  const appIcon = mediaName(manifest.app?.icon);
  if (appIcon) candidates.push(appIcon);
  for (const ability of manifest.module?.abilities ?? []) {
    const iconName = mediaName(ability?.icon);
    if (iconName && !candidates.includes(iconName)) candidates.push(iconName);
  }
  for (const name of candidates) {
    const icon = await resolveIconFromMedia(blob, entries, name, signal);
    if (icon) return { id, icon };
  }
  return undefined;
}

export async function readHapIcon(data: Uint8Array): Promise<{ id: string; icon: string } | undefined> {
  return readHapIconFromBlob(new Blob([data as Uint8Array<ArrayBuffer>]));
}

const icons = new WeakMap<HostContext, Map<string, string>>();
const key = (ref: DeviceRef, id: string) => JSON.stringify([ref.providerId, ref.generation, ref.localId, id]);

export async function rememberHapIcon(context: HostContext, ref: DeviceRef, file: File, signal: AbortSignal) {
  try {
    const item = await readHapIconFromBlob(file, signal);
    if (signal.aborted || !item) return;
    const cache = icons.get(context) ?? new Map<string, string>();
    cache.set(key(ref, item.id), item.icon);
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
    icons.set(context, cache);
  } catch { /* 不让可选的图片解析影响安装结果。 */ }
}

export function forgetHapIcon(context: HostContext, ref: DeviceRef, id: string) {
  icons.get(context)?.delete(key(ref, id));
}

export function applyHapIcons(context: HostContext, ref: DeviceRef, list: AppList): AppList {
  const cache = icons.get(context);
  if (!cache) return list;
  const details = new Map(list.applications?.map(app => [app.identifier, app]));
  return {
    ...list,
    applications: list.identifiers.map(identifier => {
      const item = details.get(identifier);
      return { identifier, label: item?.label ?? identifier, icon: item?.icon ?? cache.get(key(ref, identifier)) };
    }),
  };
}

export function createHapIconProvider(context: HostContext): ScreenAppIconProvider {
  return {
    enrich: (target, list) => applyHapIcons(context, target, list),
    forget: (target, identifier) => forgetHapIcon(context, target, identifier),
  };
}
