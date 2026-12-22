// 这里只记录已留存来源证据的上游原包；不从可变的本地重包库存推导下载身份。
export const windowsCompanions = {
  adb: { adb_win_api: 'AdbWinApi.dll', adb_win_usb_api: 'AdbWinUsbApi.dll' },
  hdc: { libusb: 'libusb_shared.dll' },
  scrcpy: {
    avcodec: 'avcodec-61.dll', avformat: 'avformat-61.dll', avutil: 'avutil-59.dll',
    swresample: 'swresample-5.dll', sdl: 'SDL2.dll', libusb: 'libusb-1.0.dll',
    adb_win_api: 'AdbWinApi.dll', adb_win_usb_api: 'AdbWinUsbApi.dll',
  },
};

const videoTools = {
  url: 'https://github.com/GyanD/codexffmpeg/releases/download/7.1.1/ffmpeg-7.1.1-essentials_build.zip',
  platform: 'win32-x64',
  version: '7.1.1',
  format: 'zip',
  sha256: '04861d3339c5ebe38b56c19a15cf2c0cc97f5de4fa8910e4d47e5e6404e4a2d4',
  size: 92234348
};
const legacyServer = {
  url: 'https://github.com/Genymobile/scrcpy/releases/download/v3.3.1/scrcpy-server-v3.3.1',
  platform: 'win32-x64',
  version: '3.3.1',
  format: 'file',
  sha256: 'a0f70b20aa4998fbf658c94118cd6c8dab6abbb0647a3bdab344d70bc1ebcbb8',
  size: 90788,
  entries: {
    server: 'payload'
  }
};
const androidBuildTools = {
  url: 'https://dl.google.com/android/repository/build-tools_r35_windows.zip',
  platform: 'win32-x64', version: '35.0.0', format: 'zip',
  sha256: '5753c679a1b90bcf6fbc9945a2ce39dfb9e74f1df0831a1e1866ae5b594326f0',
  size: 59878107,
};
const verified = {
  apkanalyzer: {
    url: 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip',
    platform: 'win32-x64', version: '12.0.0', format: 'zip',
    sha256: '4d6931209eebb1bfb7c7e8b240a6a3cb3ab24479ea294f3539429574b1eec862',
    size: 153583359,
    entries: { apkanalyzer: 'cmdline-tools/lib/apkanalyzer-classpath.jar' },
  },
  aapt2: {
    ...androidBuildTools,
    entries: { aapt2: 'android-15/aapt2.exe', properties: 'android-15/source.properties' },
  },
  apksigner: {
    ...androidBuildTools,
    entries: { jar: 'android-15/lib/apksigner.jar' },
  },
  jdk: {
    url: 'https://corretto.aws/downloads/resources/17.0.21.1.2/amazon-corretto-17.0.21.1.2-windows-x64-jdk.zip',
    platform: 'win32-x64', version: '17.0.21', format: 'zip',
    sha256: '2c8f079d861a42574718085186dccd0a15376dd6922f6abd395b4be436d780c2',
    size: 188398640,
    entries: { java: 'jdk17.0.21_1/bin/java.exe', javac: 'jdk17.0.21_1/bin/javac.exe' },
  },
  bundletool: {
    url: 'https://github.com/google/bundletool/releases/download/1.3.0/bundletool-all-1.3.0.jar',
    platform: 'win32-x64',
    version: '1.3.0',
    format: 'file',
    sha256: 'b2ad86d5ee298e9b64dd5955243fee584124434eedbe3c6401607b5ebb4e2dc5',
    size: 24788267,
    entries: {
      jar: 'payload'
    }
  },
  apktool: {
    url: 'https://github.com/iBotPeaches/Apktool/releases/download/v2.9.0/apktool_2.9.0.jar',
    platform: 'win32-x64',
    version: '2.9.0',
    format: 'file',
    sha256: 'e5ecf759297b845be64a3a5145ccc372db905b15a801a22ea1c91ee03c4c7a65',
    size: 23256540,
    entries: {
      jar: 'payload'
    }
  },
  ffmpeg: { ...videoTools, entries: { ffmpeg: 'ffmpeg-7.1.1-essentials_build/bin/ffmpeg.exe' } },
  ffprobe: { ...videoTools, entries: { ffprobe: 'ffmpeg-7.1.1-essentials_build/bin/ffprobe.exe' } },
  adb: {
    url: 'https://dl.google.com/android/repository/platform-tools_r36.0.0-win.zip',
    platform: 'win32-x64', version: '36.0.0', format: 'zip',
    sha256: '12c2841f354e92a0eb2fd7bf6f0f9bf8538abce7bd6b060ac8349d6f6a61107c',
    size: 7138784,
    entries: {
      adb: 'platform-tools/adb.exe',
      adb_win_api: 'platform-tools/AdbWinApi.dll',
      adb_win_usb_api: 'platform-tools/AdbWinUsbApi.dll',
    },
  },
  // 三项原包 URL 与下载身份来自 official-tools/download-report-1792668991093.json。
  node: {
    url: 'https://nodejs.org/dist/v24.14.0/node-v24.14.0-win-x64.zip',
    platform: 'win32-x64', version: '24.14.0', format: 'zip',
    sha256: '313fa40c0d7b18575821de8cb17483031fe07d95de5994f6f435f3b345f85c66',
    size: 36217529, entries: { node: 'node-v24.14.0-win-x64/node.exe' },
  },
  'codex-sdk': {
    url: 'https://registry.npmjs.org/@openai/codex-sdk/-/codex-sdk-0.162.1.tgz',
    platform: 'win32-x64', version: '0.162.1', format: 'tgz',
    sha256: 'ae10b9096bb72ebdf1fbac598fd87960afc1ddf5b8980fa0d38bdd6770400349',
    size: 21406, entries: { sdk: 'package/dist/index.js' },
  },
  'codex-cli': {
    url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.162.1-win32-x64.tgz',
    platform: 'win32-x64', version: '0.162.1', format: 'tgz',
    sha256: '5d48824f11a512b0ecb351461c2e90a1040c80de1026bc4a80815d5121f3936d',
    size: 165053495,
    entries: { codex: 'package/vendor/x86_64-pc-windows-msvc/bin/codex.exe' },
  },
  // 原始下载 URL、长度和摘要已记录在候选目录的 provenance.json，非许可证补充重包。
  scrcpy: {
    url: 'https://github.com/Genymobile/scrcpy/releases/download/v3.3.4/scrcpy-win64-v3.3.4.zip',
    platform: 'win32-x64', version: '3.3.4', format: 'zip',
    sha256: 'd8a155b7c180b7ca4cdadd40712b8750b63f3aab48cb5b8a2a39ac2d0d4c5d38',
    size: 7287033,
    entries: Object.fromEntries(Object.entries({ scrcpy: 'scrcpy.exe', ...windowsCompanions.scrcpy })
      .map(([key, name]) => [key, `scrcpy-win64-v3.3.4/${name}`])),
  },
};

verified.java = { ...verified.jdk, entries: { java: verified.jdk.entries.java } };
verified['scrcpy-server'] = {
  ...verified.scrcpy,
  entries: { server: 'scrcpy-win64-v3.3.4/scrcpy-server' },
};

export function verifiedOfficialSources(id, requirement) {
  if (id === 'scrcpy-server' && requirement === '=3.3.1')
    return [{ kind: 'official', ...structuredClone(legacyServer) }];
  return Object.hasOwn(verified, id) ? [{ kind: 'official', ...structuredClone(verified[id]) }] : [];
}
