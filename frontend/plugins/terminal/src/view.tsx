import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, MoreHorizontal, Pause, Play, Power, RefreshCw } from 'lucide-react';
import { hostUi } from '@deviceforge/plugin-sdk';
import type { WorkspaceViewContext } from '@deviceforge/plugin-sdk';
import { isRecord } from '@deviceforge/business-kit/api';
const { Button, JsonResult } = hostUi();
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './view/DropdownMenu.tsx';
import { ActionFeedback, ErrorNotice, useAction, useSnapshot } from '@deviceforge/business-kit/react';
import type { TerminalServices } from './services.ts';
import type { SessionInputState } from './model/index.ts';
import { TerminalViewport } from './view/TerminalViewport.tsx';
import type { TerminalViewportHandle } from './view/TerminalViewport.tsx';
import { useTerminalInput } from './view/use-terminal-input.ts';
import { TerminalHistory } from './view/TerminalHistory.tsx';

// 会话状态文案只说事实：opening 是进程还没起来，不等于「运行中」。
const stateText: Record<string, string> = {
  opening: '启动中',
  running: '运行中',
  stopping: '关闭中',
  finished: '已结束',
};
const inputText: Record<SessionInputState, string> = {
  writable: '可输入',
  unknown: '输入未确认',
  eof_pending: '正在关闭输入',
  eof: '输入已关闭',
  uncertain: '输入待确认',
};
const cleanupText: Record<string, string> = {
  complete: '清理完成',
  failed: '清理失败',
  unconfirmed: '清理未确认',
};
interface TerminalProfile {
  readonly name: string;
  readonly detail: string;
}

/** 从插件配置里读终端配置：profiles 是「名字 → 启动程序」映射，不是会话定义。 */
function readProfiles(values: unknown): TerminalProfile[] {
  if (!isRecord(values) || !isRecord(values.profiles)) return [];
  return Object.entries(values.profiles).map(([name, raw]) => {
    const record = isRecord(raw) ? raw : {};
    const executable = typeof record.executable === 'string' ? record.executable : '';
    const args = Array.isArray(record.args)
      ? record.args.filter((item): item is string => typeof item === 'string')
      : [];
    return { name, detail: [executable, ...args].filter(Boolean).join(' ') };
  });
}

const shortId = (id: string): string => id.slice(0, 8);
const dotTone = (status: string | undefined): string =>
  status === 'running'
    ? 'bg-[color:var(--success)]'
    : status === 'opening' || status === 'stopping'
      ? 'bg-[color:var(--warning)]'
      : 'bg-[color:var(--media-muted)]';

export function TerminalPage({ services, instance }: { services: TerminalServices; instance?: WorkspaceViewContext }) {
  const terminal = services.sessions;
  const snapshot = useSnapshot(terminal);
  const action = useAction();
  const reader = useAction();
  const [visible, setVisible] = useState(instance?.snapshot().visible ?? true);
  useEffect(() => {
    if (!instance) return;
    const release = instance.subscribeVisibility(setVisible);
    try {
      // 订阅后校准一次，接住首次渲染与监听登记之间的父可见性变化。
      setVisible(instance.snapshot().visible);
    } catch (error) {
      void Promise.resolve().then(release).catch(() => undefined);
      throw error;
    }
    return () => { void release(); };
  }, [instance]);
  const [profiles, setProfiles] = useState<TerminalProfile[]>([]);
  const [profilesError, setProfilesError] = useState<string | null>(null);
  const [profile, setProfile] = useState<string | null>(services.draft.profile);
  const [raw, setRaw] = useState(services.draft.raw);
  const [pausedId, setPausedId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<'history' | 'keys' | null>(null);
  useEffect(() => { services.draft.profile = profile; }, [services, profile]);
  useEffect(() => { services.draft.raw = raw; }, [services, raw]);
  const viewport = useRef<TerminalViewportHandle | null>(null);
  const session = snapshot.session;
  const input = useTerminalInput(terminal, session?.id);
  const terminalAvailable =
    snapshot.definitions?.sessions.some((item) => item.id === 'plugin.terminal.open') ?? false;
  // 路由隐藏时保留当前会话；刷新前的其他终端通过真实记录列表显式回收，不自动接回输入。
  const live = !!session && session.status !== 'finished';
  const paused = !!session && pausedId === session.id && session.status !== 'stopping';
  const writable =
    !!session &&
    session.status !== 'finished' &&
    session.status !== 'stopping' &&
    snapshot.inputState === 'writable' &&
    !input.error;

  const loadProfiles = (signal: AbortSignal) =>
    services.readProfiles(signal)
      .then((view) => {
        if (signal.aborted) return [];
        const next = readProfiles(view.values);
        setProfiles(next);
        setProfilesError(next.length ? null : '尚未添加终端配置');
        setProfile((current) =>
          next.some((item) => item.name === current) ? current : (next[0]?.name ?? null),
        );
        return next;
      })
      .catch((error: unknown) => {
        if (signal.aborted) return [];
        setProfiles([]);
        setProfilesError(error instanceof Error ? error.message : '读取终端配置失败');
        throw error;
      });

  useEffect(() => {
    void action.run(
      async (signal) => {
        // 目录与配置一起读：只有插件在册，配置才有意义。
        await terminal.refreshDefinitions(signal);
        return loadProfiles(signal);
      },
      { pending: '正在读取终端配置…' },
    );
    // 只在进入页面时读一次；后续由「刷新目录」显式重读。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminal]);

  // 关闭收据可能只有Stopping，继续读取到真实终态才能确认清理和允许新建。
  useEffect(() => {
    if (!session || !visible || paused) return;
    if (session.status === 'finished') return;
    void reader.run((signal) => terminal.pollOutput({}, signal), { quiet: true });
    return () => reader.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, session?.status, terminal, visible, paused]);

  const openWith = (name: string) => {
    if (!name || live) return;
    setPausedId(null);
    setProfile(name);
    void action.run(
      async (signal) => {
        // 服务端只留 8 条记录，且本页不接回旧会话：先把已结束的那条清掉，
        // 否则连着开几次就会撞上「会话容量已满」而页面里没有任何入口可清。
        if (session?.status === 'finished') {
          try {
            await terminal.remove(signal);
          } catch {
            // 记录可能已被别处删除，清不掉也不该挡住开新会话。
          }
        }
        return terminal.openPtyTerminal(
          name,
          viewport.current?.size() ?? { cols: 120, rows: 30 },
          signal,
        );
      },
      { key: 'open', pending: '正在打开终端…' },
    );
  };

  return (
    <div className="@container/terminal-page h-full min-h-0 min-w-0 w-full overflow-hidden">
    <section
      className="terminal-page @container/terminal flex h-full min-h-0 min-w-0 w-full flex-col overflow-y-auto overscroll-contain px-studio-compact pb-5 text-[15px] text-studio-black @min-[1000px]/terminal-page:px-studio-gutter"
      data-product-page="terminal"
      aria-label="终端"
    >
      <header className="flex min-h-[66px] min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 py-2">
        <div className="flex min-w-0 flex-[1_1_240px] items-center gap-5">
          <h1 className="truncate font-mono text-[28px] font-bold tracking-tight" title={profile ?? undefined}>{profile || '终端'}</h1>
          <span className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
            <span
              className={`size-1.5 rounded-full ${dotTone(session?.status)}`}
              aria-hidden="true"
            />
            {session ? (stateText[session.status] ?? session.status) : '未开始'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 @min-[600px]/terminal:gap-x-7 [&_button]:h-10 [&_button]:bg-transparent [&_button]:text-[15px] [&_button]:shadow-none [&_button:hover]:bg-studio-action-soft">
          <div className="flex items-stretch">
            <Button
              size="sm"
              variant="ghost"
              className="rounded-r-none px-2 text-studio-black"
              disabled={!terminalAvailable || !profile || live || action.pending}
              title={live ? '先关闭当前会话' : '用当前配置开新会话'}
              onClick={() => profile && openWith(profile)}
            >
              {action.isPending('open') ? '正在打开…' : '新会话'}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="sm"
                  variant="ghost"
                  className="rounded-l-none px-2 text-studio-black"
                  disabled={!terminalAvailable || live || action.pending}
                  aria-label="选择终端配置"
                  title="选择终端配置"
                >
                  <ChevronDown size={13} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuLabel className="text-[12px] font-normal text-[color:var(--text-faint)]">
                  选择配置并新建会话
                </DropdownMenuLabel>
                {profiles.length === 0 ? (
                  <DropdownMenuItem disabled>未读取到终端配置</DropdownMenuItem>
                ) : (
                  profiles.map((item) => (
                    <DropdownMenuItem key={item.name} onSelect={() => openWith(item.name)}>
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate font-mono text-[13px] text-[color:var(--text-strong)]">
                          {item.name}
                        </span>
                        {item.detail && (
                          <span className="truncate font-mono text-[12px] text-[color:var(--text-faint)]">
                            {item.detail}
                          </span>
                        )}
                      </span>
                      {profile === item.name && <Check size={13} className="text-primary" />}
                    </DropdownMenuItem>
                  ))
                )}
                {profilesError && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled className="text-[12px]">
                      <span className="line-clamp-2 text-left">{profilesError}</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-[13px]"
            disabled={action.pending}
            onClick={() =>
              void action.run(
                async (signal) => {
                  await terminal.refreshDefinitions(signal);
                  return loadProfiles(signal);
                },
                { key: 'refresh', pending: '正在刷新终端目录…', success: '终端目录已刷新' },
              )
            }
          >
            <RefreshCw className={action.isPending('refresh') ? 'motion-safe:animate-spin' : ''} size={13} aria-hidden="true" />
            刷新目录
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-studio-black hover:text-destructive"
            disabled={!live || action.pending || session?.status === 'stopping'}
            onClick={() => void action.run((signal) => terminal.cancel(signal), { key: 'close', pending: '正在请求关闭会话…' })}
          >
            <Power size={13} aria-hidden="true" />
            {action.isPending('close') || session?.status === 'stopping' ? '正在关闭…' : '关闭会话'}
          </Button>
        </div>
      </header>
      <ActionFeedback {...action} />
      <ErrorNotice error={reader.error} />
      {!!snapshot.errors.open && !session && (
        <p className="text-xs text-muted-foreground">未确认终端是否打开，请刷新会话记录。</p>
      )}

      <div className="flex min-w-0 grow shrink-0 basis-auto flex-col overflow-hidden rounded-xl bg-studio-black text-white" data-terminal-console>
        <div className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 border-b border-white/15 px-3 text-sm @min-[600px]/terminal:gap-x-6 @min-[600px]/terminal:px-6">
          <span className="hidden font-mono text-white/75 @sm/terminal:inline" title={session?.id}>{session ? shortId(session.id) : '交互终端'}</span>
          <span role="status">{!live ? (session ? '已结束' : '未开始') : reader.error ? '读取失败' : paused ? '读取已暂停' : reader.pending ? '正在读取' : '读取已停止'}</span>
          {live && <span className="hidden text-white/70 @min-[680px]/terminal:inline">{inputText[snapshot.inputState]}</span>}
          <span className="min-w-0 flex-1" />
          {session && (
            <span className="hidden shrink-0 font-mono text-white/75 @md/terminal:inline">光标 {snapshot.cursor}</span>
          )}
          <button
            type="button"
            aria-label={reader.pending ? '暂停读取输出' : '继续读取输出'}
            title={reader.pending ? '暂停读取（不会停止服务器会话）' : '继续读取输出'}
            disabled={!live || session?.status === 'stopping'}
            onClick={() => {
              if (!session) return;
              if (reader.pending) setPausedId(session.id);
              else if (paused) setPausedId(null);
              else void reader.run((signal) => terminal.pollOutput({}, signal), { quiet: true });
            }}
            data-feedback="press" className="flex h-10 shrink-0 items-center gap-2 rounded-md px-2 hover:bg-white/10 disabled:opacity-40"
          >
            {reader.pending ? <Pause size={14} /> : <Play size={14} />}
            <span className="hidden @min-[380px]/terminal:inline">{reader.pending ? '暂停读取输出' : '继续读取输出'}</span>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label="更多会话操作"
                data-feedback="press" className="grid size-9 shrink-0 place-items-center rounded-md hover:bg-white/10"
              >
                <MoreHorizontal size={15} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem
                disabled={!session || action.pending}
                onSelect={() =>
                  void action.run((signal) => terminal.query(signal), { pending: '正在刷新会话状态…', success: '会话状态已更新' })
                }
              >
                刷新会话状态
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={action.pending || !session || session.status !== 'finished'}
                onSelect={() =>
                  void action.run((signal) => terminal.remove(signal), { pending: '正在删除记录…', success: '记录已删除' })
                }
              >
                删除已结束记录
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={snapshot.chunks.length === 0}
                onSelect={() => viewport.current?.clear()}
              >
                清空页面输出
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!session} onSelect={() => setRaw((value) => !value)}>
                {raw ? '收起原始会话记录' : '查看原始会话记录'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <TerminalViewport
          key={session?.id ?? 'empty'}
          handle={viewport}
          chunks={snapshot.chunks}
          writable={writable}
          onData={input.input}
          onResize={(size) => {
            if (writable) input.resize(size);
          }}
        />
        {input.error && (
          <p role="alert" className="px-4 py-2 text-sm text-red-300">
            {input.error}
          </p>
        )}

        {session?.status === 'finished' && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-white/10 bg-white/[0.02] px-3.5 py-2 font-mono text-[12px] text-[color:var(--media-muted)]">
            <span>已结束</span>
            <span aria-hidden="true">·</span>
            <span>{cleanupText[session.completion?.cleanup ?? 'unconfirmed']}</span>
            {!!session.completion?.outcome?.artifacts.length && (
              <>
                <span aria-hidden="true">·</span>
                <span>{session.completion.outcome.artifacts.length} 个产物</span>
              </>
            )}
            {session.completion?.failure && (
              <span className="text-[color:color-mix(in_srgb,var(--destructive)_58%,white)]">
                {session.completion.failure.code}：{session.completion.failure.message}
              </span>
            )}
            {session.completion?.outcome?.error && (
              <span className="text-red-300">{session.completion.outcome.error}</span>
            )}
          </div>
        )}

        {!session && !action.pending && !action.error && <p className="px-6 pb-5 text-sm text-white/75">
          {!terminalAvailable ? '当前服务器未启用终端' : profilesError || '选择终端配置，再点击「新会话」'}
        </p>}
      </div>
      <div className="flex min-h-[56px] shrink-0 items-center justify-between text-sm font-medium">
        <Button type="button" variant="ghost" className="h-10 gap-2" aria-expanded={drawer === 'history'} onClick={() => setDrawer(drawer === 'history' ? null : 'history')}>
          会话记录 <ChevronDown className={drawer === 'history' ? 'rotate-180 motion-safe:transition-transform' : 'motion-safe:transition-transform'} size={16} />
        </Button>
        <Button type="button" variant="ghost" className="h-10 gap-2" aria-expanded={drawer === 'keys'} onClick={() => setDrawer(drawer === 'keys' ? null : 'keys')}>
          快捷键 <ChevronDown className={drawer === 'keys' ? 'rotate-180 motion-safe:transition-transform' : 'motion-safe:transition-transform'} size={16} />
        </Button>
      </div>
      <div data-feedback="panel" hidden={drawer !== 'keys'}>
        <div className="flex flex-wrap items-center gap-3 border-t border-border py-3 text-sm text-muted-foreground">
          {[['Tab', '补全'], ['↑ ↓', '历史命令'], ['Ctrl+C', '中断'], ['Ctrl+Shift+C', '复制'], ['Ctrl+Shift+V', '粘贴']].map(([keys, label]) => (
            <span key={keys} className="inline-flex items-center gap-1.5"><kbd className="rounded border px-1.5 py-0.5 text-xs">{keys}</kbd>{label}</span>
          ))}
          <Button type="button" size="sm" variant="ghost" className="ml-auto" onClick={() => viewport.current?.focus()} disabled={!writable}>
            聚焦终端
          </Button>
        </div>
      </div>
      <div data-feedback="panel" hidden={drawer !== 'history'}>
        <TerminalHistory terminal={terminal} records={snapshot.records} currentId={session?.id} />
      </div>

      {raw && session && (
        <div data-feedback="panel" className="flex max-h-64 shrink-0 flex-col gap-2 overflow-auto rounded-xl border border-[color:var(--hairline)] bg-[color:var(--card)] p-3">
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-[color:var(--text-muted)]">原始会话记录</span>
            <button
              type="button"
              data-feedback="press"
              onClick={() => setRaw(false)}
              className="text-[12px] text-[color:var(--text-faint)] hover:text-[color:var(--text-body)]"
            >
              收起
            </button>
          </div>
          <JsonResult value={session} />
        </div>
      )}
    </section>
    </div>
  );
}

export function mountTerminal(target: HTMLElement, services: TerminalServices, instance: WorkspaceViewContext) {
  return hostUi().mountReact(target, <TerminalPage services={services} instance={instance} />);
}
