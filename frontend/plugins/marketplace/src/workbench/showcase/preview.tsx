import type { ReactNode } from 'react';
import type { MarketplaceEntry } from '../../model/index.ts';

export function previewTheme(entry: MarketplaceEntry | null) {
  const words = entry ? `${entry.id} ${entry.name} ${entry.keywords.join(' ')}`.toLowerCase() : '';
  if (/日志|性能|调试|log|performance|debug|analysis/u.test(words) || entry?.categories.includes('analysis')) return 'analysis';
  if (/投屏|设备|mirroring|device|android|ios/u.test(words) || entry?.categories.includes('device')) return 'device';
  if (/自动|工作流|agent|\bai\b|workflow/u.test(words) || entry?.categories.includes('workflow')) return 'workflow';
  return 'workspace';
}

function WindowFrame({ children }: { children: ReactNode }) {
  return <>
    <rect x="119" y="55" width="394" height="243" rx="16" fill="#2B3D73" opacity=".12" />
    <rect x="111" y="47" width="394" height="243" rx="16" fill="#FFFFFF" stroke="#D5DEEC" />
    <path d="M127 47H489Q505 47 505 63V78H111V63Q111 47 127 47Z" fill="#F7F9FD" />
    <path d="M111 78H505" stroke="#E6EAF3" />
    <circle cx="128" cy="63" r="4" fill="#F0A6A0" />
    <circle cx="143" cy="63" r="4" fill="#F2D18A" />
    <circle cx="158" cy="63" r="4" fill="#A5CDB7" />
    <rect x="184" y="59" width="90" height="7" rx="3.5" fill="#D5DDEB" />
    {children}
  </>;
}

function DeviceGraphic({ demoStep }: { demoStep: number }) {
  return <>
    <WindowFrame>
      <rect x="124" y="92" width="367" height="183" rx="8" fill="#EBF0F9" />
      <rect x="270" y="102" width="83" height="162" rx="13" fill="#29344B" />
      <rect x="275" y="107" width="73" height="152" rx="9" fill="#E7E5F6" />
      <rect x="295" y="107" width="32" height="7" rx="3.5" fill="#29344B" />
      <rect x="282" y="129" width="59" height="53" rx="7" fill={demoStep % 2 ? '#A8D8C4' : '#B3A8EC'} />
      <circle cx="302" cy="148" r="10" fill="#FFD372" />
      <path d="M282 174L298 157L316 176L328 163L341 182H282Z" fill="#7969BA" />
      {[0, 1, 2, 3, 4, 5].map((index) => <rect key={index} x={282 + index % 3 * 21} y={197 + Math.floor(index / 3) * 23} width="16" height="16" rx="5" fill={['#7C63D7', '#70B6A0', '#EDB86D'][index % 3]} />)}
      <rect x="463" y="111" width="17" height="82" rx="7" fill="#FFFFFF" />
      {[123, 140, 157, 174].map((top) => <circle key={top} cx="471" cy={top} r="3" fill="#A6B1C4" />)}
    </WindowFrame>
    <g transform="rotate(-7 141 224)">
      <rect x="94" y="119" width="109" height="205" rx="20" fill="#2B3D73" opacity=".18" />
      <rect x="88" y="113" width="109" height="205" rx="20" fill="#26334A" />
      <rect x="94" y="119" width="97" height="193" rx="15" fill="#ECEAF8" />
      <rect x="125" y="119" width="35" height="7" rx="3.5" fill="#26334A" />
      <rect x="103" y="148" width="79" height="61" rx="9" fill="#A79BE3" />
      <circle cx="128" cy="171" r="14" fill="#FFD372" />
      <path d="M104 205L127 182L148 204L165 185L181 209H104Z" fill="#7562AF" />
      {[0, 1, 2, 3, 4, 5].map((index) => <rect key={index} x={105 + index % 3 * 27} y={230 + Math.floor(index / 3) * 29} width="20" height="20" rx="6" fill={['#7C63D7', '#70B6A0', '#EDB86D'][index % 3]} />)}
      <rect x="127" y="299" width="32" height="4" rx="2" fill="#26334A" />
    </g>
    {demoStep > 0 && <circle cx={demoStep % 2 ? 310 : 328} cy="158" r="17" fill="none" stroke="#6C4CF5" strokeWidth="3" />}
    <path d={demoStep % 2 ? 'M310 147L310 175L319 167L326 181L333 177L326 164L338 163Z' : 'M410 217L410 245L419 237L426 251L433 247L426 234L438 233Z'} fill="#2B3D73" stroke="#FFFFFF" strokeWidth="2" />
  </>;
}

function AnalysisGraphic({ demoStep, performance = false }: { demoStep: number; performance?: boolean }) {
  return <>
    <WindowFrame>
      {performance ? <>
        <rect x="127" y="94" width="360" height="174" rx="8" fill="#F7F8FC" />
        <text x="142" y="115" fontSize="12" fill="#687286">性能概览</text>
        <path d="M143 201H474M143 170H474M143 138V218" stroke="#E0E5F0" fill="none" />
        <path d={demoStep % 2 ? 'M144 193L174 176L204 184L234 145L264 163L294 133L324 159L354 148L384 174L414 143L470 153' : 'M144 184L174 172L204 195L234 158L264 171L294 142L324 176L354 152L384 181L414 161L470 172'} stroke="#6C4CF5" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        {['帧耗时', 'CPU', '内存'].map((label, index) => <g key={label}>
          <rect x={144 + index * 112} y="233" width="98" height="25" rx="6" fill={demoStep > 0 && index === (demoStep - 1) % 3 ? '#DCD2FA' : '#EAE6F5'} />
          <text x={155 + index * 112} y="250" fontSize="11" fill="#6E6188">{label}</text>
        </g>)}
      </> : <>
      <rect x="126" y="93" width="361" height="26" rx="6" fill="#F1F3F8" />
      <rect x="138" y="103" width="67" height="6" rx="3" fill="#B8C2D1" />
      <rect x="437" y="100" width="39" height="12" rx="6" fill="#E5DFFC" />
      {[0, 1, 2, 3, 4, 5].map((index) => <g key={index}>
        <rect x="136" y={138 + index * 22} width="44" height="5" rx="2.5" fill="#B9C4D6" />
        <rect x="193" y={135 + index * 22} width="27" height="12" rx="4" fill={index === (3 + demoStep) % 6 ? '#F15B40' : '#DCEDE9'} />
        <rect x="233" y={138 + index * 22} width={index % 2 ? 167 : 119} height="5" rx="2.5" fill={index === 3 ? '#D7AD61' : '#8B9AB2'} />
        <path d={`M128 ${153 + index * 22}H484`} stroke="#EEF1F6" />
      </g>)}
      </>}
    </WindowFrame>
    <g transform="rotate(-8 144 222)">
      <rect x="48" y="189" width="214" height="124" rx="12" fill="#2B3D73" opacity=".13" />
      <rect x="42" y="183" width="214" height="124" rx="12" fill="#FFFFFF" stroke="#E0D8BE" />
      <rect x="58" y="199" width="80" height="6" rx="3" fill="#B0B8C9" />
      <path d="M60 283H239M60 218V283" stroke="#E6EAF3" />
      <path d="M61 269L85 260L108 270L131 237L153 252L177 225L200 243L236 220" stroke="#6C4CF5" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="177" cy="225" r="5" fill="#FFFFFF" stroke="#6C4CF5" strokeWidth="3" />
    </g>
  </>;
}

function WorkflowGraphic({ demoStep }: { demoStep: number }) {
  return <>
    <WindowFrame>
      <rect x="125" y="92" width="367" height="184" rx="8" fill="#F5F4FA" />
      <path d="M190 169H241M311 169H361M276 188V221H360" stroke="#AA9CCF" strokeWidth="3" fill="none" />
      {[[144, 140], [243, 140], [362, 140], [362, 207]].map(([left = 0, top = 0], index) => <g key={index}>
        <rect x={left} y={top} width="68" height="55" rx="10" fill={demoStep > 0 && index === (demoStep - 1) % 4 ? '#FFD372' : '#FFFFFF'} stroke="#DAD3EE" />
        <rect x={left + 12} y={top + 11} width="18" height="18" rx="6" fill={index === 3 ? '#FFD372' : '#C5B9EE'} />
        <rect x={left + 12} y={top + 37} width="43" height="5" rx="2.5" fill="#C2BBD3" />
      </g>)}
    </WindowFrame>
    <g transform="rotate(-9 129 247)">
      <rect x="54" y="215" width="172" height="83" rx="13" fill="#2B3D73" opacity=".13" />
      <rect x="48" y="209" width="172" height="83" rx="13" fill="#FFFFFF" stroke="#DAD3EE" />
      <rect x="64" y="225" width="30" height="30" rx="9" fill="#6C4CF5" />
      <path d="M75 232L86 240L75 248Z" fill="#FFFFFF" />
      <rect x="106" y="229" width="90" height="7" rx="3.5" fill="#9890B0" />
      <rect x="106" y="244" width="61" height="5" rx="2.5" fill="#D1CBDD" />
      <rect x="64" y="270" width="132" height="4" rx="2" fill="#E5E0EE" />
    </g>
  </>;
}

function WorkspaceGraphic({ demoStep }: { demoStep: number }) {
  return <>
    <WindowFrame>
      <rect x="124" y="92" width="83" height="183" rx="7" fill="#F0F2F8" />
      {[111, 137, 163, 189, 215].map((top, index) => <rect key={top} x="139" y={top} width={index === 2 ? 43 : 51} height="6" rx="3" fill={index === 2 ? '#9B87E0' : '#C7CEDC'} />)}
      <rect x="220" y="93" width="270" height="66" rx="9" fill="#D9D3ED" />
      <circle cx="450" cy="126" r="22" fill="#C3B6E5" />
      <rect x="237" y="110" width="106" height="8" rx="4" fill="#9B8DB8" />
      <rect x="237" y="129" width="77" height="5" rx="2.5" fill="#B8ABC9" />
      {[0, 1, 2].map((index) => <g key={index}>
        <rect x={220 + index * 94} y="174" width="82" height="99" rx="8" fill={demoStep > 0 && index === (demoStep - 1) % 3 ? '#D9D3ED' : '#F2F3F8'} />
        <rect x={233 + index * 94} y="188" width="27" height="27" rx="8" fill={['#BDB0E3', '#B2D8C7', '#F0D6A2'][index]} />
        <rect x={233 + index * 94} y="231" width="52" height="5" rx="2.5" fill="#BDC5D4" />
        <rect x={233 + index * 94} y="245" width="38" height="4" rx="2" fill="#D7DCE6" />
      </g>)}
    </WindowFrame>
    <g transform="rotate(-9 133 251)">
      <rect x="45" y="208" width="172" height="99" rx="13" fill="#2B3D73" opacity=".13" />
      <rect x="39" y="202" width="172" height="99" rx="13" fill="#FFFFFF" stroke="#DAD3EE" />
      <rect x="57" y="221" width="35" height="35" rx="10" fill="#6C4CF5" />
      <path d="M67 239H82M74 232V246" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
      <rect x="106" y="226" width="81" height="7" rx="3.5" fill="#ACA3C0" />
      <rect x="106" y="242" width="55" height="5" rx="2.5" fill="#D1CBDD" />
      <rect x="57" y="276" width="130" height="5" rx="2.5" fill="#E0D9EC" />
    </g>
  </>;
}

export function MarketplacePreview({ entry, className = '', prominent = false, demoStep = 0, caption = true }: {
  entry: MarketplaceEntry | null;
  className?: string;
  prominent?: boolean;
  demoStep?: number;
  caption?: boolean;
}) {
  const theme = previewTheme(entry);
  const background = theme === 'device' ? 'bg-[#E1EEFF]' : theme === 'analysis' ? 'bg-[#FFF0CC]' : theme === 'workflow' ? 'bg-[#EEE7FD]' : 'bg-[#E4F1E9]';
  return <div className={`relative isolate overflow-hidden ${prominent ? '' : background} ${className}`}>
    <svg viewBox="0 0 560 344" role="img" aria-label={`${entry?.name ?? '工坊工具'}的功能示意图`}
      className={`h-full w-full ${prominent ? 'overflow-visible' : ''}`}>
      <title>{entry?.name ?? '工坊工具'} · 功能示意</title>
      {theme === 'device' ? <DeviceGraphic demoStep={demoStep} /> : theme === 'analysis' ? <AnalysisGraphic demoStep={demoStep} performance={/性能|performance|fps|cpu|memory/iu.test(`${entry?.name} ${entry?.id} ${entry?.keywords.join(' ')}`)} /> : theme === 'workflow' ? <WorkflowGraphic demoStep={demoStep} /> : <WorkspaceGraphic demoStep={demoStep} />}
    </svg>
    {!prominent && caption && <span className="absolute right-3 bottom-2 rounded-full bg-white/65 px-2 py-0.5 text-[10px] text-[#69758B]">功能示意</span>}
  </div>;
}
