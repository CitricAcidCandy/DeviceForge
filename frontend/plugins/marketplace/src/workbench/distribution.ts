import type { MarketplaceEntry } from '../model/index.ts';

// 仅为团队源的官方 Windows 发行生成启动器，不将任意条目、路径或命令插入脚本。
const registry = 'http://192.168.50.41:7040';
export function windowsInstaller(entry: MarketplaceEntry): string | null {
  if (entry.kind !== 'distribution' || entry.id !== 'device_forge' ||
      entry.details['package_name'] !== '@deviceforge/cli' || entry.details['entrypoint'] !== 'cli/bin/deviceforge.mjs' ||
      (entry.source !== registry && entry.source !== registry + '/') || entry.metadataIssues?.length ||
      !entry.resource_id || !/^[a-f0-9]{64}$/u.test(entry.resource_id) || !/^\d+\.\d+\.\d+$/u.test(entry.version)) return null;
  // 每版单独落盘。校验失败或已有不完整目录时不运行，不修改旧版或用户配置。
  const check = [
    "const fs=require('node:fs'),crypto=require('node:crypto');",
    "if(process.platform!=='win32'||process.arch!=='x64'||(Number(process.versions.node.split('.')[0])<22||(/^22[.]/.test(process.versions.node)&&Number(process.versions.node.split('.')[1])<18)))throw Error('Requires Windows x64 and Node.js 22.18+');",
    "fetch('" + registry + '/api/v1/resources/' + entry.resource_id + "',{redirect:'error'}).then(async r=>{",
    "if(!r.ok)throw Error('Download failed: '+r.status);const b=Buffer.from(await r.arrayBuffer());",
    "if(crypto.createHash('sha256').update(b).digest('hex')!=='" + entry.resource_id + "') throw Error('SHA-256 mismatch');",
    "fs.writeFileSync('deviceforge.tgz',b,{flag:'wx'});}).catch(e=>{console.error(e.message);process.exitCode=1})",
  ].join('');
  return [
    '@echo off', 'setlocal DisableDelayedExpansion', 'cd /d "%~dp0" || exit /b 1',
    'echo DeviceForge ' + entry.version + ' - Windows x64 - Node.js 22.18+',
    'echo Source: ' + registry, 'echo Stop the old DeviceForge server before starting this release.',
    'set "dir=DeviceForge-' + entry.version + '"',
     'if exist "%dir%\\ready-' + entry.resource_id + '" goto start',
    'mkdir "%dir%" || goto failed', 'cd "%dir%" || goto failed',
    'node -e "' + check + '" || goto failed',
    'call npm install --prefix . --ignore-scripts --no-save --no-audit --no-fund --package-lock=false .\\deviceforge.tgz || goto failed',
    'if not exist "node_modules\\@deviceforge\\cli\\cli\\bin\\deviceforge.mjs" goto failed',
    'echo OK>"ready-' + entry.resource_id + '"', 'cd ..', ':start',
    'node "%dir%\\node_modules\\@deviceforge\\cli\\cli\\bin\\deviceforge.mjs" start',
    'if errorlevel 1 goto failed', 'exit /b 0', ':failed',
    'echo Setup or launch failed. Check Node.js, the network and the target directory.', 'pause', 'exit /b 1', '',
  ].join('\r\n');
}
