import { Activity, AppWindow, Bot, ChartNoAxesCombined, CodeXml, FileArchive, Folder, ListChecks, ListOrdered, Package, PanelsTopLeft, Puzzle, Settings2, TabletSmartphone, Terminal, type LucideIcon } from 'lucide-react';
import type { BuiltinPreviewKind } from './presentation.ts';
import type { PreviewPhase } from './use-preview-playback.ts';

const builtinSymbols: Readonly<Record<string, LucideIcon>> = {
  deviceforge_analysis: ChartNoAxesCombined, deviceforge_shell: PanelsTopLeft,
  deviceforge_device_apps: AppWindow, deviceforge_devices: TabletSmartphone,
  deviceforge_performance: Activity, deviceforge_marketplace: Package,
  deviceforge_tasks: ListChecks, deviceforge_settings: Settings2, deviceforge_terminal: Terminal,
};

export function PreviewSymbol({ kind, builtinId, className = 'size-6' }: { kind?: BuiltinPreviewKind | undefined; builtinId?: string | undefined; className?: string }) {
  const symbol = builtinId && Object.hasOwn(builtinSymbols, builtinId) ? builtinSymbols[builtinId] : undefined;
  const Icon = kind === 'ai' ? Bot : kind === 'automation' ? ListOrdered : kind === 'frida' ? CodeXml : kind === 'files' ? Folder : symbol ?? Puzzle;
  return <Icon className={className} strokeWidth={1.6} />;
}

const reveal = (visible: boolean) => `transition-[opacity,transform] duration-500 motion-reduce:transition-none ${visible ? 'opacity-100' : 'translate-y-1 opacity-0'}`;

export function FeatureVisual({ kind, phase }: { kind: BuiltinPreviewKind; phase: PreviewPhase }) {
  return <svg viewBox="0 0 480 300" aria-hidden="true" className="size-full" fill="none">
    {kind === 'ai' ? <>
      <rect x="16" y="30" width="448" height="250" rx="12" className="fill-card stroke-border" />
      <path d="M146 30V280" className="stroke-border" />
      <text x="32" y="64" className="fill-muted-foreground text-[16px] font-medium">当前实例</text>
      <rect x="28" y="84" width="106" height="52" rx="6" className="fill-primary/10" />
      <text x="44" y="118" className="fill-primary text-[18px]">会话说明</text>
      <text x="44" y="184" className="fill-foreground text-[18px]">单次任务</text>
      <text x="164" y="66" className="fill-foreground text-[18px] font-medium">实时会话</text>
      <text x="350" y="66" className="fill-muted-foreground text-[16px]">SDK / CLI</text>
      <rect x="164" y="84" width="280" height="78" rx="8" className="fill-primary/10" />
      <text x="180" y="116" className="fill-foreground text-[20px]">实时会话和单次任务</text>
      <text x="180" y="144" className="fill-foreground text-[20px]">有什么区别？</text>
      <g className={reveal(phase >= 1)}>
        <rect x="164" y="174" width="280" height="62" rx="8" className="fill-muted" />
        <text x="180" y="200" className="fill-foreground text-[18px]">实时会话可继续追问；</text>
        <text x="180" y="224" className="fill-foreground text-[18px]">单次任务查看最终结果。</text>
      </g>
      <g className={reveal(phase === 2)}><rect x="164" y="246" width="280" height="24" rx="6" className="fill-background stroke-border" /><text x="176" y="265" className="fill-muted-foreground text-[16px]">继续这轮会话…</text><path d="M421 251L427 258L421 265" className="stroke-primary" strokeWidth="2" /></g>
    </> : kind === 'automation' ? <>
      <rect x="16" y="30" width="448" height="250" rx="12" className="fill-card stroke-border" />
      <text x="36" y="68" className="fill-foreground text-[20px] font-medium">输入录制与回放</text>
      <path d="M48 114V230" className="stroke-border" strokeWidth="2" />
      {['选择目标', '点击与输入', '回放步骤'].map((name, index) => <g key={name}>
        <circle cx="48" cy={114 + index * 58} r="16" className={phase === index ? 'fill-primary/15' : 'fill-muted'} />
        <text x="43" y={122 + index * 58} className={`text-[18px] ${phase === index ? 'fill-primary' : 'fill-muted-foreground'}`}>{index + 1}</text>
        <rect x="78" y={92 + index * 58} width="366" height="44" rx="7" className={`stroke-border ${phase === index ? 'fill-primary/10' : 'fill-muted/60'}`} />
        <text x="96" y={122 + index * 58} className="fill-foreground text-[20px]">{name}</text>
        {index === 2 && <path d="M419 220V240L435 230Z" className={phase === index ? 'stroke-primary' : 'stroke-muted-foreground'} strokeWidth="2" />}
      </g>)}
    </> : kind === 'frida' ? <>
      <rect x="16" y="30" width="448" height="250" rx="12" className="fill-foreground" />
      <path d="M16 84H464M144 84V280" className="stroke-background/20" />
      <text x="36" y="67" className="fill-background text-[20px] font-medium">进程与脚本</text>
      <text x="32" y="121" className="fill-background/60 text-[16px]">目标进程</text>
      <rect x="28" y="133" width="108" height="40" rx="6" className="fill-background/10" />
      <text x="38" y="161" className="fill-background text-[18px]">示例应用</text>
      <text x="164" y="119" className="fill-background/70 text-[16px]">script.js</text>
      <text x="164" y="160" className="fill-background text-[20px] font-mono">send(&apos;hello&apos;)</text>
      <path d="M144 202H464" className="stroke-background/20" />
      <text x="164" y="229" className="fill-background/60 text-[16px]">CONSOLE</text>
      <g className={reveal(phase === 2)}><text x="164" y="262" className="fill-background text-[20px] font-mono">&gt; hello</text></g>
    </> : <>
      <rect x="16" y="30" width="448" height="250" rx="12" className="fill-card stroke-border" />
      <text x="36" y="68" className="fill-foreground text-[20px] font-medium">文件与产物</text>
      <path d="M16 84H464M194 84V280" className="stroke-border" />
      <rect x="28" y="98" width="154" height="44" rx="6" className="fill-primary/10" />
      <g transform="translate(36 108)" className="text-muted-foreground"><FileArchive size={24} /></g>
      <text x="68" y="125" className="fill-foreground text-[16px]">archive.zip</text>
      <g transform="translate(36 163)" className="text-muted-foreground"><Folder size={24} /></g>
      <text x="68" y="182" className="fill-body text-[18px]">文件目录</text>
      <text x="212" y="119" className="fill-muted-foreground text-[16px]">ZIP 目录 · 分页</text>
      <g transform="translate(212 143)" className="text-muted-foreground"><Folder size={22} /></g>
      <text x="244" y="160" className="fill-foreground text-[20px]">output /</text>
      <rect x="238" y="174" width="194" height="28" rx="5" className={`fill-primary/10 transition-opacity duration-500 motion-reduce:transition-none ${phase >= 1 ? 'opacity-100' : 'opacity-0'}`} />
      <text x="244" y="196" className={`text-[18px] ${phase >= 1 ? 'fill-primary' : 'fill-body'}`}>result.json</text>
      <text x="244" y="229" className="fill-body text-[18px]">trace.txt</text>
      <rect x="212" y="246" width="232" height="26" rx="6" className={`stroke-border ${phase === 2 ? 'fill-primary/10' : 'fill-muted'}`} />
      <text x="226" y="267" className={`text-[18px] ${phase === 2 ? 'fill-primary' : 'fill-body'}`}>下载原字节</text>
      <path d="M423 251V267M417 261L423 267L429 261" className={phase === 2 ? 'stroke-primary' : 'stroke-muted-foreground'} strokeWidth="2" />
    </>}
  </svg>;
}
