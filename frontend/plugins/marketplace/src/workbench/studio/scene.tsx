import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { ArrowRight, RotateCcw } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { MarketplaceEntry } from '../../model/index.ts';
import { familyStyles, resourceFamily, type ResourceFamily } from './identity.ts';

type SceneStep = 0 | 1 | 2;
interface SceneState { step: SceneStep; advance(): void }
const SceneContext = createContext<SceneState | null>(null);

export function StudioSceneProvider({ children }: { children: ReactNode }) {
  const [step, setStep] = useState<SceneStep>(0);
  return <SceneContext value={{ step, advance: () => setStep((current) => current === 0 ? 1 : current === 1 ? 2 : 0) }}>{children}</SceneContext>;
}

function useScene() {
  const scene = useContext(SceneContext);
  if (!scene) throw new Error('功能示意需要自己的步骤上下文');
  return scene;
}

const stages: Record<ResourceFamily, readonly [string, string, string]> = {
  performance: ['准备采样基线', '绘出一次采样', '圈定波动位置'],
  device: ['准备连接两端', '画面传到电脑', '输入落回对应位置'],
  workflow: ['准备两项输入', '交给处理节点', '汇入同一份输出'],
  files: ['选定源文件', '文件经过传输通道', '文件落入目标目录'],
  general: ['扩展与宿主就位', '扩展接入对应位置', '查看返回内容'],
};
const firstActions: Record<ResourceFamily, string> = {
  performance: '录一段', device: '连一下', workflow: '运行示意', files: '传一份', general: '接一下',
};
const descriptions: Record<ResourceFamily, readonly [string, string, string]> = {
  performance: ['先保留一条基线，采样轨迹还未出现。', '一条采样线从左向右展开，原来的基线保留。', '标记同一条轨迹上的峰值，回看波动发生的位置。'],
  device: ['设备和电脑各在一端，还没有画面传递。', '连接线贯通，两端出现相同的画面结构。', '电脑上的输入点，在设备画面的对应位置得到反馈。'],
  workflow: ['两项输入等待汇合，处理节点和输出位置保持不动。', '输入沿各自的连线汇入中间节点，由它统一处理。', '处理后的内容沿输出连线进入结果，输入仍留在原处。'],
  files: ['源文件与目标目录分开摆放，文件还未开始传输。', '同一份文件沿通道前进，传输轨迹连接两端。', '文件进入目标目录，源文件保留，输出位置可以辨认。'],
  general: ['扩展块与宿主中的接入位置各自可见。', '扩展块进入对应位置，连接从这里开始。', '接入位置保持不变，右侧出现它返回的内容。'],
};
const pathMotion = 'transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none';

function PerformanceScene({ step }: { step: SceneStep }) {
  return <>
    <path d="M18 16V70H261M18 31H261M18 49H261" fill="none" stroke="currentColor" strokeOpacity=".13" />
    <path d="M18 61H261" fill="none" stroke="currentColor" strokeOpacity=".3" strokeDasharray="3 4" />
    <text x="20" y="11" fontSize="8" fill="currentColor" opacity=".7">示意采样值</text>
    <path d="M19 62L38 60L57 63L76 54L95 57L114 46L133 54L152 49L171 21L190 52L209 48L228 56L259 51"
      pathLength="100" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
      strokeDasharray="100" strokeDashoffset={step === 0 ? 100 : 0}
      className={hostUi().cn(pathMotion, step === 0 && 'duration-0')} />
    <circle cx="19" cy="62" r="2.5" fill="currentColor" />
    {step === 2 && <>
      <path d="M171 29V70" stroke="currentColor" strokeOpacity=".35" strokeDasharray="2 3" />
      <circle cx="171" cy="21" r="7" fill="white" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="171" cy="21" r="2.5" fill="currentColor" />
      <path d="M181 20H197" stroke="currentColor" strokeWidth="1" />
      <rect x="198" y="11" width="53" height="18" rx="9" fill="white" />
      <text x="224.5" y="23" textAnchor="middle" fontSize="8" fill="currentColor">波动位置</text>
    </>}
    <text x="19" y="83" fontSize="7" fill="currentColor" opacity=".6">开始</text>
    <text x="261" y="83" textAnchor="end" fontSize="7" fill="currentColor" opacity=".6">采样轨迹</text>
  </>;
}

function DeviceScene({ step }: { step: SceneStep }) {
  return <>
    <path d="M73 42H137" fill="none" stroke="currentColor" strokeOpacity=".18" strokeWidth="2" strokeDasharray="3 4" />
    <path d="M73 42H137" fill="none" stroke="currentColor" strokeWidth="2" pathLength="100" strokeDasharray="100" strokeDashoffset={step === 0 ? 100 : 0} className={pathMotion} />
    <circle cx="78" cy="42" r="2" fill="currentColor" /><circle cx="133" cy="42" r="2" fill="currentColor" />
    <rect x="32" y="6" width="40" height="69" rx="8" fill="white" stroke="currentColor" strokeWidth="1.8" />
    <path d="M46 11H58M48 70H56" stroke="currentColor" strokeOpacity=".4" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="38" y="18" width="28" height="46" rx="2" fill="currentColor" fillOpacity={step === 0 ? '.04' : '.12'} />
    <rect x="138" y="12" width="111" height="58" rx="5" fill="white" stroke="currentColor" strokeWidth="1.5" />
    <path d="M183 70V77H204V70M176 78H211" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <rect x="145" y="19" width="97" height="43" rx="2" fill="currentColor" fillOpacity={step === 0 ? '.04' : '.12'} />
    {step > 0 && <>
      <rect x="42" y="23" width="20" height="11" rx="2" fill="currentColor" fillOpacity=".35" />
      <rect x="42" y="38" width="8" height="16" rx="2" fill="currentColor" fillOpacity=".2" />
      <rect x="54" y="38" width="8" height="16" rx="2" fill="currentColor" fillOpacity=".2" />
      <rect x="151" y="24" width="85" height="12" rx="2" fill="currentColor" fillOpacity=".35" />
      <rect x="151" y="40" width="38" height="16" rx="2" fill="currentColor" fillOpacity=".2" />
      <rect x="197" y="40" width="39" height="16" rx="2" fill="currentColor" fillOpacity=".2" />
    </>}
    {step === 2 && <>
      <circle cx="57" cy="46" r="6" fill="white" stroke="currentColor" strokeWidth="1.4" /><circle cx="57" cy="46" r="2" fill="currentColor" />
      <circle cx="215" cy="48" r="6" fill="white" stroke="currentColor" strokeWidth="1.4" /><circle cx="215" cy="48" r="2" fill="currentColor" />
      <path d="M219 52L224 63L226 58L231 56Z" fill="currentColor" stroke="white" strokeWidth="1" />
    </>}
    <text x="52" y="87" textAnchor="middle" fontSize="8" fill="currentColor" opacity=".65">设备端</text>
    <text x="241" y="82" textAnchor="end" fontSize="8" fill="currentColor" opacity=".65">客户端</text>
  </>;
}

function WorkflowScene({ step }: { step: SceneStep }) {
  return <>
    <path d="M61 25H81V44H109M61 63H81V44M171 44H212" fill="none" stroke="currentColor" strokeOpacity=".17" strokeWidth="1.5" />
    <path d="M61 25H81V44H109M61 63H81V44" fill="none" stroke="currentColor" strokeWidth="1.8" pathLength="100" strokeDasharray="100" strokeDashoffset={step === 0 ? 100 : 0} className={pathMotion} />
    <path d="M171 44H212" fill="none" stroke="currentColor" strokeWidth="1.8" pathLength="100" strokeDasharray="100" strokeDashoffset={step === 2 ? 0 : 100} className={pathMotion} />
    <rect x="15" y="13" width="46" height="24" rx="5" fill="white" stroke="currentColor" strokeOpacity=".35" />
    <rect x="15" y="51" width="46" height="24" rx="5" fill="white" stroke="currentColor" strokeOpacity=".35" />
    <path d="M24 22H49M24 28H40M24 60H42M24 66H51" stroke="currentColor" strokeWidth="2" strokeOpacity=".5" strokeLinecap="round" />
    <path d="M121 19H159L173 44L159 69H121L107 44Z" fill={step > 0 ? 'currentColor' : 'white'} fillOpacity={step > 0 ? '.16' : '1'} stroke="currentColor" strokeWidth="1.5" />
    {step === 0 ? <><path d="M130 37H151M130 44H145M130 51H151" stroke="currentColor" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" /></>
      : step === 1 ? <><circle cx="140" cy="44" r="11" fill="white" stroke="currentColor" /><path d="M135 40H145M135 44H141M135 48H145" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></>
        : <path d="M131 44L138 51L150 37" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
    <path d="M214 21H248L260 33V67H214Z" fill="white" stroke="currentColor" strokeOpacity={step === 2 ? '1' : '.25'} strokeWidth="1.2" strokeLinejoin="round" />
    {step === 2 ? <>
      <path d="M248 21V33H260M222 40H251M222 49H251M222 58H241" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="258" cy="24" r="7" fill="currentColor" /><path d="M255 24L257 26L261 22" fill="none" stroke="white" strokeWidth="1.3" strokeLinecap="round" />
    </> : <path d="M223 44H251" stroke="currentColor" strokeOpacity=".15" strokeDasharray="2 3" />}
    <text x="38" y="86" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">输入</text>
    <text x="140" y="83" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">{step === 1 ? '处理输入' : '处理节点'}</text>
    <text x="237" y="81" textAnchor="middle" fontSize="8" fill="currentColor" opacity=".65">输出文件</text>
  </>;
}

function FilesScene({ step }: { step: SceneStep }) {
  const position = step === 0 ? 57 : step === 1 ? 128 : 214;
  return <>
    <path d="M57 46H220" fill="none" stroke="currentColor" strokeOpacity=".15" strokeWidth="2" strokeDasharray="3 4" />
    <path d="M57 46H220" fill="none" stroke="currentColor" strokeWidth="2" pathLength="100" strokeDasharray="100" strokeDashoffset={step === 0 ? 100 : step === 1 ? 52 : 0} className={pathMotion} />
    <path d="M24 15H48L59 26V70H24Z" fill="white" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M48 15V27H59M31 38H49M31 46H45M31 54H49" fill="none" stroke="currentColor" strokeOpacity=".45" strokeWidth="1.4" />
    <rect x="109" y="28" width="62" height="36" rx="18" fill="white" stroke="currentColor" strokeOpacity=".2" />
    <path d="M119 37L124 32L129 37M151 55L156 60L161 55" fill="none" stroke="currentColor" strokeOpacity={step === 1 ? '1' : '.25'} strokeWidth="1.2" strokeLinecap="round" />
    <path d="M197 25H215L222 33H257V70H197Z" fill="white" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M197 36H260L253 70H197Z" fill="currentColor" fillOpacity=".1" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <g transform={`translate(${position} 0)`} className="transition-transform duration-500 ease-out motion-reduce:transition-none">
      <rect x="-8" y="37" width="16" height="20" rx="3" fill="currentColor" />
      <path d="M-4 43H4M-4 47H4M-4 51H1" stroke="white" strokeWidth="1" strokeLinecap="round" />
    </g>
    {step === 2 && <><circle cx="252" cy="27" r="8" fill="currentColor" /><path d="M248 27L251 30L256 24" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></>}
    <text x="41" y="84" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">源文件</text>
    <text x="140" y="78" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">传输通道</text>
    <text x="227" y="84" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">目标目录</text>
  </>;
}

function GeneralScene({ step }: { step: SceneStep }) {
  return <>
    <path d="M59 44H117M166 44H212" fill="none" stroke="currentColor" strokeOpacity=".18" strokeWidth="1.5" strokeDasharray="3 4" />
    <rect x="105" y="16" width="70" height="56" rx="7" fill="white" stroke="currentColor" strokeWidth="1.4" />
    <path d="M118 33H130V27H142V33H154V56H142V62H130V56H118Z" fill="currentColor" fillOpacity=".08" stroke="currentColor" strokeOpacity=".4" strokeDasharray="2 3" />
    <g transform={`translate(${step === 0 ? 31 : 118} 0)`} className="transition-transform duration-500 ease-out motion-reduce:transition-none">
      <path d="M0 33H12V27H24V33H36V56H24V62H12V56H0Z" fill="currentColor" stroke="white" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M11 44L16 49L25 40" fill="none" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
    </g>
    <path d="M175 44H211" fill="none" stroke="currentColor" strokeWidth="1.5" pathLength="100" strokeDasharray="100" strokeDashoffset={step === 2 ? 0 : 100} className={pathMotion} />
    <rect x="212" y="25" width="46" height="39" rx="5" fill="white" stroke="currentColor" strokeOpacity={step === 2 ? '1' : '.2'} />
    {step === 2 && <path d="M222 36H248M222 44H241M222 52H248" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />}
    <text x="49" y="82" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">扩展块</text>
    <text x="140" y="84" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">宿主接入位置</text>
    <text x="235" y="78" textAnchor="middle" fontSize="7" fill="currentColor" opacity=".65">返回内容</text>
  </>;
}

function SceneDiagram({ family, step }: { family: ResourceFamily; step: SceneStep }) {
  if (family === 'performance') return <PerformanceScene step={step} />;
  if (family === 'device') return <DeviceScene step={step} />;
  if (family === 'workflow') return <WorkflowScene step={step} />;
  if (family === 'files') return <FilesScene step={step} />;
  return <GeneralScene step={step} />;
}

function SceneContent({ entry, compact }: { entry: MarketplaceEntry; compact: boolean }) {
  const { step, advance } = useScene();
  const family = resourceFamily(entry);
  const id = useId();
  const action = compact ? step === 0 ? firstActions[family] : step === 1 ? '看结果' : '重新演示' : step === 2 ? '重新演示' : '下一步';
  const button = <button type="button" aria-label={compact ? `试演 ${entry.name}` : step === 2 ? '重新演示' : '下一步演示'} aria-describedby={id}
    onClick={(event) => { event.stopPropagation(); advance(); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}
    className={hostUi().cn('inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-current/20 bg-white/80 text-current transition-colors hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6C4CF5] motion-reduce:transition-none', compact ? 'h-8 px-3 text-[12px] font-medium text-[#4D3E5D]' : 'h-8 self-start px-3 text-[11px]')}>
    {step === 2 && <RotateCcw aria-hidden="true" className="size-3" />}{action}{step < 2 && <ArrowRight aria-hidden="true" className="size-3" />}
  </button>;
  return <div data-studio-scene={family} data-scene-step={step}
    className={hostUi().cn('isolate overflow-hidden rounded-xl border border-[#E6EAF3]', compact ? 'relative h-[144px] w-full' : 'grid grid-cols-[minmax(0,2fr)_minmax(164px,1fr)] max-[620px]:grid-cols-1', compact && familyStyles[family])}>
    <div className={hostUi().cn('relative min-w-0 overflow-hidden', familyStyles[family], compact ? 'h-[104px] pt-1' : 'flex h-[230px] flex-col justify-center px-4 pb-4')}>
      <span className={hostUi().cn('absolute z-10 text-[9px] text-current/65', compact ? 'top-2 left-3' : 'top-3 left-4')}>{compact ? '功能示意' : '仅为功能示意'}</span>
      <svg viewBox="0 0 280 88" role="img" aria-label={`${entry.name} · ${stages[family][step]} · 功能示意`}
        className={hostUi().cn('block w-full overflow-hidden', compact ? 'h-[100px]' : 'max-h-[180px] flex-1')}>
        <SceneDiagram family={family} step={step} />
      </svg>
    </div>
    {compact ? <div className="absolute inset-x-3 bottom-2 flex items-center justify-between gap-2">
      <p id={id} className="min-w-0 truncate text-[10px] text-current/70">{step + 1} / 3 · {stages[family][step]}</p>{button}
    </div> : <div className="flex min-w-0 flex-col justify-between gap-4 border-l border-[#E6EAF3] bg-white p-4 text-[#70627F] max-[620px]:border-t max-[620px]:border-l-0">
      <div><p className="mb-3 font-mono text-[11px] tracking-[0.08em] text-[#AA9FBA]">0{step + 1} / 03</p>
        <p id={id} role="status" aria-label="演示步骤" className="text-[13px] leading-5 font-medium text-[#51445F]">{step + 1} / 3 · {stages[family][step]}</p>
        <p className="mt-2 text-[11px] leading-5 text-[#8F839C]">{descriptions[family][step]}</p>
      </div>
      <div className="flex flex-col gap-3">{button}<p className="text-[10px] leading-4 text-[#A198AB]">仅展示本地示意，不连接设备或执行插件。</p></div>
    </div>}
  </div>;
}

export function StudioScene({ entry, compact = false }: { entry: MarketplaceEntry; compact?: boolean }) {
  const scene = useContext(SceneContext);
  if (!scene) return <StudioSceneProvider><SceneContent entry={entry} compact={compact} /></StudioSceneProvider>;
  return <SceneContent entry={entry} compact={compact} />;
}

export function StudioSceneStatus({ entry }: { entry: MarketplaceEntry }) {
  const scene = useContext(SceneContext);
  const step = scene?.step ?? 0;
  return <p role="status" aria-label={`${entry.name}示意状态`} className="text-[11px] leading-5 text-[#92859F]">{step + 1} / 3 · {stages[resourceFamily(entry)][step]}</p>;
}
