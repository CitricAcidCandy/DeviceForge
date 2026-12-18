import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { MarketplaceEntry } from '../../model/index.ts';
import type { MarketplaceServices } from '../services.ts';
import { useSnapshot } from '../hooks.ts';
import { MigrationView } from './view.tsx';
import type { MigrationSessionPort } from './ports.ts';
import type { MigrationFeedback } from './controller.ts';
import { waitForMigration } from './model.ts';

async function publishFeedback(services: MarketplaceServices, value: MigrationFeedback, signal: AbortSignal): Promise<boolean> {
  if (!services.context.services || signal.aborted) return false;
  try {
    await waitForMigration(services.context.services.call({ id: 'host.message', version: '1' }, {
      action: 'publish', level: value.level, title: value.title, logId: value.logId,
    }, signal), signal);
    return !signal.aborted;
  } catch { return false; }
}

interface WorkspaceSession extends MigrationSessionPort {
  readonly key: string;
  readonly entry: MarketplaceEntry;
  readonly services: MarketplaceServices;
  fallback: string | null;
}

export function useMigrationWorkspace(services: MarketplaceServices, visible: boolean) {
  const sessions = useRef(new Map<string, WorkspaceSession>());
  const [selected, setSelected] = useState<WorkspaceSession | null>(null);
  const listFocus = useRef<HTMLElement>(null);
  const returnFocus = useRef<readonly (RefObject<HTMLButtonElement | null> | undefined)[]>([]);
  useEffect(() => () => {
    for (const session of sessions.current.values()) session.controller.dispose();
    sessions.current.clear();
  }, [services]);
  useEffect(() => {
    selected?.controller.setVisible(visible);
    if (selected && !visible) selected.fallback = null;
  }, [selected, visible]);
  useLayoutEffect(() => {
    if (selected || !visible) return;
    const target = returnFocus.current.map((reference) => reference?.current)
      .find((button) => button?.isConnected && !button.disabled && !button.closest('[hidden],[inert]'));
    if (target) target.focus();
    else if (returnFocus.current.length) listFocus.current?.focus();
  }, [selected, visible]);
  function open(entry: MarketplaceEntry, origin?: RefObject<HTMLButtonElement | null>, fallback?: RefObject<HTMLButtonElement | null>) {
    if (!services.migrationFactory) return;
    const key = `${entry.source}:${entry.id}:${entry.version}:${entry.resource_id}`;
    let session = sessions.current.get(key);
    if (!session) {
      const port = services.migrationFactory(entry, {
        signal: services.context.signal,
        refresh: (signal) => services.installed.refresh(signal),
        async feedback(value, signal) {
          const sent = await publishFeedback(services, value, signal);
          const current = sessions.current.get(key);
          if (!sent && current && !signal.aborted && value.level !== 'success' && value.level !== 'info') current.fallback = value.title;
        },
      });
      session = { ...port, key, entry, services, fallback: null };
      sessions.current.set(key, session);
    }
    selected?.controller.setVisible(false);
    session.fallback = null;
    session.controller.setVisible(visible);
    returnFocus.current = [origin, fallback];
    setSelected(session);
  }
  function close() {
    selected?.controller.setVisible(false);
    if (selected) selected.fallback = null;
    setSelected(null);
  }
  return { selected, open, close, listFocus };
}

export function MigrationWorkspace({ session, onBack, visible = true }: { readonly session: WorkspaceSession; readonly onBack: () => void; readonly visible?: boolean }) {
  const state = useSnapshot(session.controller.model);
  const [checkingDirectory, setCheckingDirectory] = useState(false);
  const [fallback, setFallback] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const copy = useRef<AbortController | null>(null);
  useLayoutEffect(() => { root.current?.querySelector<HTMLElement>('h1')?.focus(); }, [session]);
  useEffect(() => {
    mounted.current = true;
    if (session.controller.model.snapshot().phase === 'idle' && !session.controller.model.snapshot().error)
      void session.controller.preflight().then(() => { if (mounted.current) setFallback(session.fallback); });
    return () => { mounted.current = false; copy.current?.abort(); };
  }, [session]);
  useEffect(() => {
    if (!visible) { copy.current?.abort(); setFallback(null); }
  }, [visible]);
  function run(command: () => Promise<void>) {
    session.fallback = null;
    setFallback(null);
    void command().then(() => { if (mounted.current) setFallback(session.fallback); });
  }
  return <div ref={root} className="h-full min-h-0 min-w-0 overflow-y-auto overscroll-contain" onKeyDown={(event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onBack(); }
  }}>
    <MigrationView presentation={session.presentation()} state={state}
      onCopy={(label, value) => {
        copy.current?.abort();
        const controller = new AbortController();
        copy.current = controller;
        const lifetime = AbortSignal.any([controller.signal, session.services.context.signal]);
        const timeout = AbortSignal.timeout(5000);
        const signal = AbortSignal.any([lifetime, timeout]);
        setFallback(null);
        void (async () => {
          let copied = false;
          try {
            if (!navigator.clipboard) throw new Error('剪贴板不可用');
            await waitForMigration(navigator.clipboard.writeText(value), signal);
            copied = true;
          } catch {}
          if (!mounted.current || lifetime.aborted) return;
          const title = copied ? `${label}已复制` : timeout.aborted
            ? '复制超时，请选择原标识手动复制' : '复制失败，请选择原标识手动复制';
          const feedbackSignal = AbortSignal.any([lifetime, AbortSignal.timeout(5000)]);
          const sent = await publishFeedback(session.services, { level: copied ? 'success' : 'error',
            title, logId: null }, feedbackSignal);
          if (!sent && !copied && mounted.current && !lifetime.aborted) setFallback(title);
        })();
      }}
      checkingDirectory={checkingDirectory}
      onConfirm={() => run(session.controller.confirm)} onPreflight={() => run(session.controller.preflight)}
      onQuery={() => run(session.controller.query)} onBack={onBack}
      onCheckDirectory={() => {
        setCheckingDirectory(true);
        run(async () => { try { await session.controller.checkDirectory(); } finally { if (mounted.current) setCheckingDirectory(false); } });
      }} />
    {fallback && <p role="alert" className="mx-7 mb-6 break-words text-sm text-destructive">{fallback}</p>}
  </div>;
}
