import { useEffect, useRef, useState } from 'react';
import type { MarketplaceController, MarketplaceKind } from '../../../model/index.ts';
import { createMarketplacePublishEntry, draftFromMetadata, emptyMarketplaceUploadDraft, initialMarketplaceUploadDraft } from '../../upload.ts';
import type { MarketplaceUploadDraft } from '../../upload.ts';
import { runUploadPreparation } from '../../upload-preparation/index.ts';
import type { PreparedUpload, UploadInspection, UploadSelection } from '../../upload-preparation/index.ts';
import { publicationErrorMessage } from '../../components/MarketplaceUploadDialog/feedback.ts';

export function useStudioUpload(marketplace: MarketplaceController, visible: boolean, onPublished: () => void) {
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState(initialMarketplaceUploadDraft);
  const [selection, setSelection] = useState<UploadSelection | null>(null);
  const [inspection, setInspection] = useState<UploadInspection | null>(null);
  const [prepared, setPrepared] = useState<PreparedUpload | null>(null);
  const [pending, setPending] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const request = useRef<AbortController | null>(null);
  const publishing = useRef(false);
  const autofilledSelection = useRef<UploadSelection | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  useEffect(() => { if (!visible) cancel(); }, [visible]);
  function select(next: UploadSelection | null) {
    if (request.current || completed) return;
    autofilledSelection.current = null;
    setSelection(next); setDraft(current => emptyMarketplaceUploadDraft(current.kind));
    setInspection(null); setPrepared(null); setError(''); setMessage(''); setUncertain(false);
  }
  function update<K extends keyof MarketplaceUploadDraft>(key: K, value: MarketplaceUploadDraft[K]) {
    if (request.current || completed) return;
    setDraft((current) => ({ ...current, [key]: value })); setPrepared(null); setError(''); setMessage(''); setUncertain(false);
  }
  function changeKind(kind: MarketplaceKind) {
    if (request.current || completed) return;
    select(null);
    setDraft(emptyMarketplaceUploadDraft(kind));
  }
  async function next() {
    if (request.current || pending || completed) return;
    if (!selection) { setError('请先选择要上传的包或资源文件'); return; }
    const controller = new AbortController(); request.current = controller; setPending(true); setError(''); setMessage(''); setUncertain(false);
    try {
      const metadata = step === 1 ? createMarketplacePublishEntry(draft, 'pending') : undefined;
      const result = await runUploadPreparation({ selection, kind: draft.kind, ...(metadata ? { metadata } : {}) }, controller.signal);
      if (controller.signal.aborted || request.current !== controller) return;
      const inspected = 'inspection' in result ? result.inspection : result;
      setInspection(inspected);
      if (step === 0) {
        if (autofilledSelection.current !== selection) {
          if (inspected.metadata) setDraft(draftFromMetadata(inspected.metadata));
          else if (inspected.identity) setDraft((current) => ({ ...current, id: inspected.identity?.id ?? current.id, version: inspected.identity?.version ?? current.version, details: JSON.stringify({ plugin_kind: inspected.identity?.kind }) }));
          autofilledSelection.current = selection;
        }
        setStep(1);
      } else {
        if (!('inspection' in result)) throw new Error('未获得最终上传文件');
        setPrepared(result); setStep(2);
      }
    } catch (reason) { if (!controller.signal.aborted) setError(publicationErrorMessage(reason, '无法准备上传内容')); }
    finally { if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setPending(false); } }
  }
  async function publish() {
    if (request.current || pending || completed) return;
    if (!prepared) { setError('请先检查并准备最终文件'); setStep(0); return; }
    try { createMarketplacePublishEntry(draft, 'pending'); } catch (reason) { setError(publicationErrorMessage(reason, '请检查市场资料')); setStep(1); return; }
    const controller = new AbortController(); request.current = controller; publishing.current = true; setPending(true); setError(''); setMessage(''); setUncertain(false);
    try {
      const source = marketplace.currentUrl();
      const resource = await marketplace.upload(prepared.file, draft.kind, controller.signal, source);
      controller.signal.throwIfAborted();
      if (resource.sha256 !== prepared.sha256) throw new Error('上传后的 SHA-256 与最终文件不一致，已停止发布');
      await marketplace.publish(createMarketplacePublishEntry(draft, resource.sha256), controller.signal, source);
      controller.signal.throwIfAborted(); setCompleted(true); setMessage(`已上传并发布「${draft.name}」${draft.version}`); publishing.current = false;
      try { onPublished(); } catch { setMessage(`已发布「${draft.name}」，请手动刷新目录。`); }
    } catch (reason) { if (!controller.signal.aborted) { setError(publicationErrorMessage(reason, '上传发布失败')); setUncertain(true); } }
    finally { if (request.current === controller) { request.current = null; publishing.current = false; if (!controller.signal.aborted) setPending(false); } }
  }
  function cancel() {
    if (!request.current) return;
    const wasPublishing = publishing.current; request.current.abort(); request.current = null; publishing.current = false; setPending(false); setError('');
    setMessage(wasPublishing ? '已取消当前发布等待。' : '已取消检查和打包。'); setUncertain(wasPublishing);
  }
  return { step, setStep, draft, selection, inspection, prepared, pending, completed, error, message, uncertain, select, update, changeKind, next, publish, cancel,
    selectionFailed(reason: unknown) { setError(reason instanceof Error ? reason.message : '无法读取所选内容'); } };
}
