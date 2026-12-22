// HOScrcpy 输出单路低延迟 H.264，不带音频、时间戳或 B 帧重排信息。
// 只封装浏览器 MSE 需要的初始化段和单帧片段，保留原始压缩数据。
function join(...parts: Uint8Array[]) {
  const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { data.set(part, at); at += part.length; }
  return data;
}
const bytes = (...values: number[]) => Uint8Array.of(...values);
const u16 = (n: number) => bytes(n >>> 8, n);
const u32 = (n: number) => bytes(n >>> 24, n >>> 16, n >>> 8, n);
const zeros = (size: number) => new Uint8Array(size);
const ascii = (text: string) => new TextEncoder().encode(text);
const box = (name: string, ...fields: Uint8Array[]) =>
  join(u32(8 + fields.reduce((length, field) => length + field.length, 0)), ascii(name), ...fields);
const matrix = join(u32(0x10000), zeros(12), u32(0x10000), zeros(12), u32(0x40000000));

/** 从 SPS 读取实际可见尺寸，含非 16 倍数的手机屏幕裁剪。位读取和循环均有界。 */
function dimensions(sps: Uint8Array) {
  const rbsp = new Uint8Array(sps.length);
  let length = 0, bit = 0;
  for (let i = 1; i < sps.length; i++) {
    if (i >= 3 && sps[i] === 3 && sps[i - 1] === 0 && sps[i - 2] === 0) continue;
    rbsp[length++] = sps[i]!;
  }
  const invalid = () => new Error('H.264 视频尺寸参数无效');
  function read(n: number) {
    if (bit + n > length * 8) throw invalid();
    let value = 0;
    for (let i = 0; i < n; i++, bit++) value = value * 2 + ((rbsp[bit >> 3]! >> (7 - (bit & 7))) & 1);
    return value;
  }
  function ue() {
    let n = 0;
    while (!read(1)) if (++n > 30) throw invalid();
    return 2 ** n - 1 + read(n);
  }
  const profile = read(8);
  read(16); ue();
  let chroma = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135, 144].includes(profile)) {
    const format = ue();
    if (format > 3) throw invalid();
    chroma = format === 3 && read(1) ? 0 : format;
    ue(); ue(); read(1);
    if (read(1)) {
      for (let i = 0; i < (format === 3 ? 12 : 8); i++) {
        if (!read(1)) continue;
        let scale = 8;
        for (let j = 0; scale && j < (i < 6 ? 16 : 64); j++) {
          const delta = ue();
          scale = (scale + (delta % 2 ? (delta + 1) / 2 : -delta / 2)) & 255;
        }
      }
    }
  }
  ue();
  const order = ue();
  if (order === 0) ue();
  else if (order === 1) {
    read(1); ue(); ue();
    const count = ue();
    if (count > 255) throw invalid();
    for (let i = 0; i < count; i++) ue();
  } else if (order !== 2) throw invalid();
  ue(); read(1);
  const columns = ue() + 1, rows = ue() + 1, fields = 2 - read(1);
  if (fields === 2) read(1);
  read(1);
  let width = columns * 16, height = rows * fields * 16;
  if (read(1)) {
    width -= (ue() + ue()) * (chroma === 1 || chroma === 2 ? 2 : 1);
    height -= (ue() + ue()) * fields * (chroma === 1 ? 2 : 1);
  }
  if (width < 1 || height < 1 || width > 8192 || height > 8192) throw invalid();
  return { width, height };
}

// 桥接服务上限 30 fps。1 tick 对应一帧，静止期间不填充重复画面。
const rate = 30;
export function initialization(sps: Uint8Array, pps: Uint8Array) {
  if (!pps.length || pps.length > 65535 || sps.length > 65535) throw new Error('H.264 参数集长度无效');
  const { width, height } = dimensions(sps);
  const avcC = box('avcC', bytes(1), sps.subarray(1, 4), bytes(255, 225), u16(sps.length), sps,
    bytes(1), u16(pps.length), pps);
  const sample = box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000),
    u32(0x480000), zeros(4), u16(1), zeros(32), u16(24), u16(65535), avcC);
  const table = box('stbl', box('stsd', zeros(4), u32(1), sample), box('stts', zeros(8)),
    box('stsc', zeros(8)), box('stsz', zeros(12)), box('stco', zeros(8)));
  const info = box('minf', box('vmhd', u32(1), zeros(8)),
    box('dinf', box('dref', zeros(4), u32(1), box('url ', u32(1)))), table);
  const media = box('mdia', box('mdhd', zeros(12), u32(rate), zeros(4), u16(0x55c4), zeros(2)),
    box('hdlr', zeros(8), ascii('vide'), zeros(13)), info);
  const track = box('trak', box('tkhd', u32(7), zeros(8), u32(1), zeros(24), matrix,
    u32(width << 16), u32(height << 16)), media);
  const movie = box('moov', box('mvhd', zeros(12), u32(rate), zeros(4), u32(0x10000), u16(256),
    zeros(10), matrix, zeros(24), u32(2)), track,
    box('mvex', box('trex', zeros(4), u32(1), u32(1), u32(1), zeros(8))));
  return join(box('ftyp', ascii('isom'), u32(512), ascii('isomiso6avc1mp41')), movie);
}

export function fragment(index: number, key: boolean, slices: readonly Uint8Array[]) {
  const length = slices.reduce((sum, part) => sum + 4 + part.length, 0);
  // tfhd 以 moof 为基址，trun 逐帧声明大小和同步标记。时长沿用 trex 的 1 tick。
  const moof = box('moof', box('mfhd', zeros(4), u32(index + 1)), box('traf',
    box('tfhd', u32(0x020000), u32(1)), box('tfdt', zeros(4), u32(index)),
    box('trun', u32(0x601), u32(1), zeros(4), u32(length), u32(key ? 0x02000000 : 0x01010000))));
  new DataView(moof.buffer).setUint32(moof.length - 12, moof.length + 8);
  const result = new Uint8Array(moof.length + 8 + length);
  result.set(moof); result.set(u32(8 + length), moof.length); result.set(ascii('mdat'), moof.length + 4);
  let offset = moof.length + 8;
  for (const slice of slices) {
    result.set(u32(slice.length), offset); result.set(slice, offset + 4); offset += 4 + slice.length;
  }
  return result;
}
