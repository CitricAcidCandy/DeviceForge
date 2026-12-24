import { useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { DeviceScreenSource } from '@deviceforge/devices/model';

type Tools = NonNullable<DeviceScreenSource['diagnostics']>;

export function DockDiagnostics({ tools, close }: { tools: Tools; close: () => void }) {
  const current = useRef<AbortController | null>(null);
  const [command, setCommand] = useState('');
  const [output, setOutput] = useState('');
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => () => current.current?.abort(), [tools]);

  async function execute(item: Tools['commands'][number]) {
    current.current?.abort();
    const controller = current.current = new AbortController();
    setCommand(item.command);
    setBusy(true);
    setOutput('');
    try {
      const text = await item.run(controller.signal);
      if (!controller.signal.aborted) setOutput(text);
    } catch (error) {
      if (!controller.signal.aborted) setOutput(error instanceof Error ? error.message : '查询失败');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section aria-label={tools.title + ' 调试'} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
  }} className="absolute bottom-full right-0 mb-2 max-h-[min(65cqh,440px)] w-full max-w-96 overflow-auto rounded-2xl border border-hairline bg-card p-3 text-xs text-foreground shadow-lg">
    <div className="flex items-center justify-between">
      <strong>{tools.title} 调试</strong>
      <button type="button" aria-label="关闭调试" className="grid size-7 place-items-center rounded-full hover:bg-studio-selected" onClick={close}><X size={16} /></button>
    </div>
    <div className="mt-2 grid grid-cols-3 gap-1">
      {tools.commands.map(item => <button key={item.command} type="button" title={item.command}
        aria-pressed={command === item.command} onClick={() => void execute(item)}
        className="rounded-lg bg-studio-action-soft px-1 py-2 hover:bg-studio-selected aria-pressed:bg-studio-selected">
        {item.label}
      </button>)}
    </div>
    {command && <div className="mt-3 select-text rounded-lg bg-studio-action-soft p-2">
      <code className="break-all">{command}</code>
      <pre aria-busy={busy} className="mt-2 max-h-48 overflow-auto whitespace-pre">{busy ? '查询中…' : output}</pre>
    </div>}
  </section>;
}
