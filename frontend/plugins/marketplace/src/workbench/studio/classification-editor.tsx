import { useEffect, useRef, useState } from 'react';
import { hostUi } from '@deviceforge/plugin-sdk';
import { Tags } from 'lucide-react';
import type { PluginClassification } from '../classification.ts';

import { ClassificationFields } from './operations/classification-fields.tsx';

export interface ClassificationEditorProps {
  options: PluginClassification;
  value: PluginClassification;
  save(value: PluginClassification, signal: AbortSignal): Promise<void>;
}

export function ClassificationEditor({ value, options, save }: ClassificationEditorProps) {
  const { Button } = hostUi();
  const [draft, setDraft] = useState<PluginClassification | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); }, []);
  async function submit() {
    if (!draft || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setSaving(true); setError('');
    try {
      await save(draft, controller.signal);
      if (!controller.signal.aborted) setDraft(null);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '分类保存失败');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }
  if (!draft) return <Button type="button" size="sm" variant="ghost" className="-ml-2 h-8 gap-1.5 text-[13px]" onClick={() => setDraft(value)}><Tags className="size-4" />编辑分类</Button>;
  return <div className="my-3 min-w-0 space-y-3 border-y py-4" data-cover-obstacle>
    <ClassificationFields value={draft} options={options} disabled={saving} onChange={setDraft} />
    {error && <p role="alert" className="break-words text-xs text-destructive">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={() => { setError(''); setDraft(null); }}>取消</Button>
      <Button type="button" size="sm" disabled={saving} onClick={submit}>{saving ? '保存中…' : '保存分类'}</Button>
    </div>
  </div>;
}
