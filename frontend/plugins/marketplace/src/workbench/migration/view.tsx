import { useId } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { ChevronDown, Copy, Layers, LoaderCircle } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { MigrationPhase, MigrationState } from './model.ts';
import type { MigrationPresentation } from './presentation.ts';

interface MigrationViewProps {
  readonly presentation: MigrationPresentation;
  readonly state: MigrationState<unknown>;
  readonly onConfirm: () => void;
  readonly onPreflight: () => void;
  readonly onQuery: () => void;
  readonly onCheckDirectory: () => void;
  readonly onBack: () => void;
  readonly onCopy?: (label: string, value: string) => void;
  readonly checkingDirectory: boolean;
}

const phaseLabels: Record<MigrationPhase, string> = {
  idle: '待预检', checking: '正在预检', ready: '待确认', blocked: '需处理阻断',
  submitting: '正在提交', running: '迁移进行中', succeeded: '已完成',
  failed: '任务未完成', unknown: '结果待核对',
};

function MigrationEvidence({ state, onCopy }: {
  readonly state: MigrationState<unknown>;
  readonly onCopy: MigrationViewProps['onCopy'];
}) {
  const { Button } = hostUi();
  const hasJob = Boolean(state.job?.id.trim());
  const entries = [
    { label: '任务 ID', value: hasJob ? state.job?.id : null, copyable: true },
    { label: '操作', value: hasJob ? state.job?.operation : null, copyable: false },
    { label: '任务状态', value: hasJob ? state.job?.status : null, copyable: false },
    { label: '计划日志 ID', value: state.planLogId, copyable: true },
    { label: '提交日志 ID', value: state.submitLogId, copyable: true },
    { label: '查询日志 ID', value: state.queryLogId, copyable: true },
  ].filter((entry) => entry.value?.trim());
  if (!entries.length) return null;
  return <dl data-migration-evidence className="grid min-w-0 gap-3 border-t border-border pt-5 text-xs leading-[18px]">
    {entries.map((entry) => <div key={entry.label} className="grid min-w-0 gap-1 @min-[600px]/migration:grid-cols-[100px_minmax(0,1fr)] @min-[600px]/migration:gap-4">
      <dt className="text-muted-foreground">{entry.label}</dt>
      <dd className="flex min-w-0 items-start gap-3">
        <span className="min-w-0 flex-1 select-text font-mono [overflow-wrap:anywhere]">{entry.value}</span>
        {entry.copyable && entry.value && onCopy && <Button type="button" variant="ghost" aria-label={`复制${entry.label}`}
          className="h-9 shrink-0 px-2 text-xs" onClick={() => { if (entry.value?.trim()) onCopy(entry.label, entry.value); }}>
          <Copy aria-hidden="true" className="size-3.5" />复制
        </Button>}
      </dd>
    </div>)}
  </dl>;
}

function MigrationConfigurations({ configurations, id }: {
  readonly configurations: MigrationPresentation['configurations'];
  readonly id: string;
}) {
  if (!configurations.length) return null;
  return <section data-migration-plan aria-labelledby={`${id}-configurations`}>
    <h3 id={`${id}-configurations`} className="text-sm leading-[22px] font-semibold">合并后的组件与配置</h3>
    <div className="mt-3 divide-y divide-border">
      {configurations.map((configuration) => <details key={configuration.key} data-migration-configuration className="group min-w-0 py-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 rounded-sm py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1 text-sm leading-[22px] [overflow-wrap:anywhere]">
            {configuration.label}<span className="mt-1 block font-mono text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">{configuration.revisionLabel}</span>
          </span>
          <ChevronDown aria-hidden="true" className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform duration-180 group-open:rotate-180 motion-reduce:transition-none" />
        </summary>
        <dl className="mt-2 min-w-0 text-xs leading-[18px]"><dt className="text-muted-foreground">组件身份（类型:ID）</dt>
          <dd className="mt-1 select-text font-mono [overflow-wrap:anywhere]">{configuration.key}</dd>
        </dl>
      </details>)}
    </div>
  </section>;
}

export function MigrationView({ presentation, state, onConfirm, onPreflight, onQuery, onCheckDirectory, onBack, onCopy, checkingDirectory }: MigrationViewProps) {
  const { Button, cn } = hostUi();
  const reducedMotion = useReducedMotion();
  const id = useId();
  const { phase } = state;
  const busy = phase === 'checking' || phase === 'submitting' || state.querying || checkingDirectory;
  const blocked = presentation.issues.some((issue) => issue.blocking);
  const canConfirm = phase === 'ready' && state.plan !== null && !blocked && !busy;
  const hasJob = Boolean(state.job?.id.trim());
  const taskPhase = phase === 'running' || phase === 'unknown';
  const canPreflight = phase === 'idle' || phase === 'blocked' || phase === 'failed';
  const preflightLabel = phase === 'idle' ? '开始预检' : '重新预检';
  const backLabel = phase === 'submitting' || phase === 'running' || phase === 'checking' ? '停止等待并返回' : '返回';
  const submitted = phase === 'submitting' || phase === 'running' || phase === 'unknown' || phase === 'succeeded' || phase === 'failed';
  const evidenceStage = submitted ? hasJob ? 'task' : 'submission' : 'plan';
  const evidence = <div data-migration-handoff={evidenceStage} className="min-w-0 space-y-5">
    {evidenceStage === 'plan' && <MigrationConfigurations configurations={presentation.configurations} id={id} />}
    {phase === 'checking' && <p className="text-sm leading-[22px] text-muted-foreground">正在核对组件归属与配置修订，尚未提交迁移。</p>}
    {phase === 'submitting' && <p className="text-sm leading-[22px] text-muted-foreground">正在等待受理回执；返回仅停止前台等待，不代表迁移已取消或回滚。</p>}
    {phase === 'running' && hasJob && <p className="text-sm leading-[22px] text-muted-foreground">已受理，等待真实任务终态；返回不会取消后端任务。</p>}
    {phase === 'unknown' && <div data-migration-unknown className="rounded-lg border border-[#8A5C2B]/20 bg-[#8A5C2B]/5 p-4 text-sm leading-[22px] text-[#8A5C2B] dark:text-warning">
      {hasJob ? '尚未确认原任务终态。请沿下方原任务身份查询，不要重新提交迁移。'
        : '未收到任务 ID，无法查询原任务。核对安装目录只能查看当前事实，不能证明本次提交成功；请勿重新提交迁移。'}
    </div>}
    <MigrationEvidence state={state} onCopy={onCopy} />
  </div>;
  return <section data-migration-view data-phase={phase} aria-labelledby={`${id}-title`}
    className="@container/migration min-w-0 bg-[#F4F4F1] text-[#252832] dark:bg-background dark:text-foreground">
    <div className="min-w-0 p-4 @min-[600px]/migration:p-7">
      <header className="mb-6 flex min-w-0 flex-wrap items-center gap-3">
        <h1 id={`${id}-title`} tabIndex={-1} className="text-2xl leading-9 font-semibold tracking-tight">合并安装</h1>
      </header>
      <div data-migration-columns className="grid min-w-0 grid-cols-1 items-start gap-6 @min-[1080px]/migration:grid-cols-[360px_minmax(0,1fr)]">
        <div data-migration-sources className="min-w-0 rounded-xl border border-border bg-[#F9F8F4] p-5 dark:bg-card @min-[600px]/migration:p-6">
          <h2 className="text-sm leading-[22px] font-semibold">当前独立安装</h2>
          <ul className="mt-4 grid min-w-0 gap-3 @min-[600px]/migration:grid-cols-2 @min-[1080px]/migration:grid-cols-1">
            {presentation.sources.map((source) => <li key={source.key} className="min-w-0 rounded-lg border border-border bg-background/65 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-[18px] text-muted-foreground">
                <span>{source.kindLabel}</span><span>{source.stateLabel}</span>
              </div>
              <h3 className="mt-2 text-sm leading-[22px] font-medium [overflow-wrap:anywhere]">{source.label}</h3>
              <p className="mt-1 select-text font-mono text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">{source.key}</p>
            </li>)}
          </ul>
        </div>
        <section aria-labelledby={`${id}-target`} className="min-w-0 rounded-xl border border-hairline bg-card">
          <header data-migration-target className="flex min-w-0 items-start gap-4 rounded-t-xl border-b border-hairline bg-surface-chrome p-5 @min-[600px]/migration:p-6">
            <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-studio-black text-studio-selected"><Layers aria-hidden="true" className="size-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-xs leading-[18px] text-muted-foreground">目标复合发布</p>
              <h2 id={`${id}-target`} className="mt-1 text-2xl leading-9 font-semibold tracking-tight [overflow-wrap:anywhere]">{presentation.targetLabel}</h2>
              <p data-migration-target-id className="mt-1 select-text font-mono text-xs leading-[18px] text-muted-foreground [overflow-wrap:anywhere]">{presentation.targetId}</p>
              <div className="mt-2 flex min-w-0 flex-wrap gap-x-5 gap-y-1 text-sm leading-[22px]">
                <span className="font-mono [overflow-wrap:anywhere]">v{presentation.version}</span>
                <span>{presentation.enabled === null ? '启停状态待核对' : presentation.enabled ? '合并后启用' : '合并后停用'}</span>
              </div>
            </div>
          </header>
          <motion.div layout={reducedMotion ? false : true} initial={false}
            transition={{ duration: reducedMotion ? 0 : 0.18, ease: 'easeOut' }}
            data-migration-decision className="min-w-0 p-5 @min-[600px]/migration:p-6">
            <div role="status" aria-live="polite" aria-atomic="true" aria-busy={busy}
              className={cn('flex items-center gap-2 text-sm leading-[22px] font-medium',
                phase === 'unknown' && 'text-[#8A5C2B] dark:text-warning', phase === 'failed' && 'text-[#9F1239] dark:text-destructive')}>
              {(busy || phase === 'running') && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />}
              {phaseLabels[phase]}
            </div>
            <div className="mt-4 space-y-5">
              {presentation.issues.length > 0 && <ul id={`${id}-issues`} aria-label="迁移预检事项" className="space-y-3">
                {presentation.issues.map((issue) => <li key={issue.key} tabIndex={issue.blocking ? -1 : undefined}
                  className={cn('min-w-0 rounded-lg border p-3 text-sm leading-[22px] [overflow-wrap:anywhere]', issue.blocking
                    ? 'border-[#9F1239]/20 bg-[#9F1239]/5 text-[#9F1239] dark:text-destructive'
                    : 'border-[#8A5C2B]/20 bg-[#8A5C2B]/5 text-[#8A5C2B] dark:text-warning')}>
                  {issue.message}
                </li>)}
              </ul>}
              {reducedMotion ? evidence : <AnimatePresence mode="wait" initial={false}>
                <motion.div key={evidenceStage} data-migration-transition={evidenceStage} className="min-w-0 overflow-clip"
                  initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.09, ease: 'easeOut' }}>
                  {evidence}
                </motion.div>
              </AnimatePresence>}
              {phase === 'ready' && blocked && <p id={`${id}-blocked`} className="text-sm leading-[22px] text-[#9F1239] dark:text-destructive">请先处理上方阻断项，返回后重新预检。</p>}
              {phase === 'ready' && state.plan === null && <p id={`${id}-plan`} className="text-sm leading-[22px] text-muted-foreground">当前预检计划不可用，请返回后重新预检。</p>}
              <div data-migration-actions className="flex min-w-0 flex-col items-stretch gap-3 border-t border-border pt-3 pb-3 @min-[600px]/migration:flex-row @min-[600px]/migration:flex-wrap @min-[600px]/migration:items-center">
                {phase === 'ready' && <Button type="button" className="h-11 whitespace-normal" disabled={!canConfirm}
                  aria-describedby={blocked ? `${id}-blocked ${id}-issues` : state.plan === null ? `${id}-plan` : undefined}
                  onClick={() => { if (canConfirm) onConfirm(); }}>保留配置并合并</Button>}
                {canPreflight && <Button type="button" className="h-11 whitespace-normal" disabled={busy}
                  onClick={() => { if (!busy) onPreflight(); }}>{preflightLabel}</Button>}
                {taskPhase && (hasJob ? <Button type="button" className="h-11 whitespace-normal" disabled={busy}
                  onClick={() => { if (!busy) onQuery(); }}>{state.querying ? '正在查询原任务' : '查询原任务'}</Button>
                  : <Button type="button" className="h-11 whitespace-normal" disabled={busy}
                    onClick={() => { if (!busy) onCheckDirectory(); }}>{checkingDirectory ? '正在核对安装目录' : '核对安装目录'}</Button>)}
                <Button type="button" variant="outline" className="h-11 whitespace-normal" onClick={onBack}>{backLabel}</Button>
              </div>
            </div>
          </motion.div>
        </section>
      </div>
    </div>
  </section>;
}
