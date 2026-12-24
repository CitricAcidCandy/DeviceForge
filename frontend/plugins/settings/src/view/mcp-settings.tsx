import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, LoaderCircle, Search } from 'lucide-react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { mcpTools, platformCall, SETTINGS_MCP_SERVICE } from '../platform.ts';
import type { McpTool } from '../platform.ts';
import { ActionMessageFallback, Button, cn, Input, useAction } from '../view-support.tsx';
import { settingsButtonClass } from './primitives.tsx';
import { usePlatformFeature } from './platform-feature.ts';
import { SettingsWindow } from './window.tsx';
import { SettingsReveal } from './motion.tsx';

const toolPageSize = 30;

export function McpSettings({ context, baseUrl, visible, onServer }: {
  readonly context: HostContext;
  readonly baseUrl: string | null;
  readonly visible: boolean;
  readonly onServer: () => void;
}) {
  const addressId = useId();
  const [tools, setTools] = useState<readonly McpTool[] | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(toolPageSize);
  const action = useAction(context);
  const feature = usePlatformFeature(context, SETTINGS_MCP_SERVICE);
  const currentAddress = useRef(baseUrl), lastAddress = useRef(baseUrl);
  currentAddress.current = baseUrl;
  if (baseUrl) lastAddress.current = baseUrl;
  useEffect(() => {
    action.cancel(); setTools(null); setFailure(null); setExpanded(null);
    setFilter(''); setLimit(toolPageSize);
  }, [baseUrl, feature, action.cancel]);
  useEffect(() => { if (!visible) setExpanded(null); }, [visible]);
  function read() {
    const address = baseUrl;
    if (!visible || !address || !feature || action.pending) return;
    setFailure(null);
    void action.run(async (signal) => {
      try {
        const result = await platformCall(feature, SETTINGS_MCP_SERVICE, { action: 'listTools' }, signal);
        if (!signal.aborted && currentAddress.current === address) setTools(mcpTools(result.data));
        return result;
      } catch (error) {
        if (!signal.aborted && currentAddress.current === address) setFailure(error);
        throw error;
      }
    }, { success: '工具目录已更新' });
  }
  const shownAddress = baseUrl ?? lastAddress.current;
  const search = filter.trim().toLowerCase();
  const matches = search ? tools?.filter((tool) =>
    [tool.name, tool.title, tool.description].some((text) => text?.toLowerCase().includes(search))) : tools;
  return <SettingsWindow title="MCP 接入" compact>
    <section aria-label="MCP 接入设置" className="min-w-0">
      <div className="flex min-w-0 flex-col gap-4 rounded-xl bg-studio-action-soft p-studio-compact @min-[600px]/settings-content:flex-row @min-[600px]/settings-content:items-center @min-[600px]/settings-content:justify-between">
        <div className="min-w-0 flex-1">
          <h3 id={addressId} className="text-studio-note text-muted-foreground">{baseUrl ? '接入地址' : '最近确认的接入地址'}</h3>
          <p aria-labelledby={addressId} className="mt-1 break-all font-mono text-studio-section font-semibold text-studio-black select-text @min-[800px]/settings-content:text-studio-page">{shownAddress ? new URL('/mcp', shownAddress).href : '尚未取得服务器地址'}</p>
        </div>
        <div className="flex w-full shrink-0 flex-wrap items-center gap-3 @min-[600px]/settings-content:w-auto">
          {action.pending && <Button type="button" variant="outline" disabled={!visible} className={settingsButtonClass} onClick={action.stopWaiting}>取消等待</Button>}
          <Button type="button" aria-busy={action.pending} disabled={!feature || !baseUrl || !visible || action.pending} onClick={read}
            className={cn(settingsButtonClass, 'w-full justify-between @min-[520px]/settings-content:w-40')}>
            {action.pending ? '正在读取…' : '读取工具目录'}{action.pending ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
          </Button>
        </div>
      </div>
      <ActionMessageFallback action={action} />
      {!baseUrl && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-l-2 border-warning pl-3">
        <p role="status" className="text-[13px] leading-6">服务器地址待核对，当前不能读取工具目录。</p>
        <Button type="button" variant="outline" disabled={!visible} className={cn(settingsButtonClass, 'border-transparent bg-[var(--settings-cta)] text-[var(--settings-cta-ink)] hover:bg-[var(--settings-cta)]')} onClick={onServer}>去服务器核对<ArrowRight aria-hidden="true" /></Button>
      </div>}
      <div className="mt-7 flex min-h-10 min-w-0 flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-baseline gap-2 text-studio-section font-semibold">工具目录
          {tools && <span role="status" className="font-mono text-studio-note font-normal text-muted-foreground tabular-nums">{search ? `${matches?.length} / ` : ''}{tools.length}</span>}
        </h3>
        {tools && tools.length > 0 && <label htmlFor={`${addressId}-filter`} className="flex h-10 w-full min-w-0 items-center gap-2 rounded-lg bg-studio-scope px-3 focus-within:ring-2 focus-within:ring-ring @min-[520px]/settings-content:w-72">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">筛选工具</span>
          <Input id={`${addressId}-filter`} type="search" value={filter} placeholder="筛选工具" disabled={!visible} className="border-0 bg-transparent p-0 focus-visible:ring-0"
            onChange={(event) => { setFilter(event.currentTarget.value); setLimit(toolPageSize); setExpanded(null); }} />
        </label>}
      </div>
      {tools === null && !action.pending && !failure && feature && baseUrl && <p className="mt-3 text-[13px] leading-6 text-muted-foreground">尚未读取工具目录</p>}
      {action.pending && <p role="status" className="mt-3 text-[13px] leading-6 text-muted-foreground">正在读取当前接入地址的工具目录…</p>}
      {!feature && <p role="status" className="mt-5 text-[13px] leading-6 text-[var(--settings-muted)]">目录读取能力暂不可用，不能据此判断服务器离线。</p>}
      {tools && !tools.length && <p role="status" className="mt-5 text-[13px] leading-6 text-[var(--settings-muted)]">服务器返回空工具目录。</p>}
      {tools && tools.length > 0 && matches?.length === 0 && <p role="status" className="mt-4 border-t border-border py-5 text-studio-note text-muted-foreground">没有匹配的工具</p>}
      {matches && matches.length > 0 && <div className="mt-3 divide-y divide-border border-t border-border">{matches.slice(0, limit).map((tool) => <article key={tool.name} className="min-w-0 py-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-1">
          <div className="min-w-0 flex-1">
            <h4 className={cn('break-words text-[14px] font-semibold leading-6', !tool.title && 'break-all font-mono')}>{tool.title ?? tool.name}</h4>
            {tool.title && <code className="mt-0.5 block break-all text-[12px] leading-5 text-muted-foreground">{tool.name}</code>}
          </div>
          <button type="button" disabled={!visible} aria-expanded={expanded === tool.name} aria-controls={`${addressId}-${encodeURIComponent(tool.name)}`} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-2 text-[13px] text-primary transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none" onClick={(event) => {
            // 收起时原文会先被卸载，需在它离开 DOM 前把焦点交还触发器。
            if (expanded === tool.name) event.currentTarget.focus({ preventScroll: true });
            setExpanded((previous) => previous === tool.name ? null : tool.name);
          }}>输入契约<ChevronDown aria-hidden="true" className={cn('size-4 transition-transform duration-200 motion-reduce:transition-none', expanded === tool.name && 'rotate-180')} /></button>
        </div>
        {tool.description && <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-6">{tool.description}</p>}
        <SettingsReveal id={`${addressId}-${encodeURIComponent(tool.name)}`} label={`${tool.name} 输入契约`} open={expanded === tool.name} active={visible}>
          {expanded === tool.name && <pre tabIndex={0} aria-label={`${tool.name} 输入契约原文`} className="mt-3 max-h-80 overflow-auto rounded-xl bg-studio-black p-4 font-mono text-studio-note leading-6 text-studio-white outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">{JSON.stringify(tool.inputSchema, null, 2)}</pre>}
        </SettingsReveal>
      </article>)}</div>}
      {matches && matches.length > limit && <Button type="button" variant="secondary" className={cn(settingsButtonClass, 'mt-3 w-full')} disabled={!visible}
        onClick={() => setLimit((count) => count + toolPageSize)}>显示更多工具</Button>}
    </section>
  </SettingsWindow>;
}
