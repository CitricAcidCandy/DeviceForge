import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, CloudUpload } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../ui.tsx';
import type { MarketplaceController } from '../../../model/index.ts';
import {
  createMarketplacePublishEntry,
  initialMarketplaceUploadDraft,
  draftFromMetadata,
  emptyMarketplaceUploadDraft,
  type MarketplaceUploadDraft,
} from '../../upload.ts';
import { MarketplaceUploadForm } from '../MarketplaceUploadForm/index.tsx';
import {
  MarketplaceUploadReviewStep,
  MarketplaceUploadSteps,
  type MarketplaceUploadStep,
} from '../MarketplaceUploadSteps/index.tsx';
import { runUploadPreparation, type PreparationExecutor, type PreparedUpload, type UploadInspection, type UploadSelection } from '../../upload-preparation/index.ts';
import { publicationErrorMessage } from '../MarketplaceUploadDialog/feedback.ts';

export function LegacyMarketplaceUploadDialog({
  open,
  visible = true,
  onOpenChange,
  marketplace,
  onPublished,
  prepare = runUploadPreparation,
  modeSelector,
  onPendingChange,
}: {
  open: boolean;
  visible?: boolean;
  onOpenChange: (open: boolean) => void;
  marketplace: MarketplaceController;
  onPublished(): void | Promise<void>;
  prepare?: PreparationExecutor;
  modeSelector?: ReactNode;
  onPendingChange?: (pending: boolean) => void;
}) {
  const [step, setStep] = useState<MarketplaceUploadStep>(1);
  const [draft, setDraft] = useState<MarketplaceUploadDraft>(initialMarketplaceUploadDraft);
  const [selection, setSelection] = useState<UploadSelection | null>(null);
  const [inspection, setInspection] = useState<UploadInspection | null>(null);
  const [prepared, setPrepared] = useState<PreparedUpload | null>(null);
  const [pending, setPending] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const request = useRef<AbortController | null>(null);
  const publishing = useRef(false);
  const autofilledSelection = useRef<UploadSelection | null>(null);

  useEffect(() => () => {
    const controller = request.current;
    request.current = null;
    controller?.abort();
  }, []);
  useEffect(() => onPendingChange?.(pending), [pending, onPendingChange]);
  useEffect(() => { if (!visible) cancel(); }, [visible]);

  useEffect(() => {
    if (!open) {
      request.current?.abort();
      request.current = null;
      publishing.current = false;
      setPending(false);
      return;
    }
    request.current?.abort();
    setStep(1);
    setDraft(initialMarketplaceUploadDraft);
    setSelection(null);
    autofilledSelection.current = null;
    setInspection(null);
    setPrepared(null);
    setPending(false);
    setCompleted(false);
    setFeedback(null);
    setError(null);
    setNotice(null);
    setUncertain(false);
  }, [open]);

  function updateDraft<K extends keyof MarketplaceUploadDraft>(
    key: K,
    value: MarketplaceUploadDraft[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
    setFeedback(null);
    setError(null);
    setNotice(null);
    setUncertain(false);
    setPrepared(null);
  }

  function close(nextOpen: boolean) {
    if (!nextOpen && pending) return;
    if (!nextOpen) request.current?.abort();
    onOpenChange(nextOpen);
  }

  async function nextStep() {
    if (pending || completed || request.current) return;
    setError(null);
    setNotice(null);
    setUncertain(false);
    if (step === 1) {
      if (!selection) {
        setError('请先选择要上传的包或资源文件');
        return;
      }
      const controller = new AbortController();
      request.current = controller;
      setPending(true);
      try {
        const result = await prepare({ selection, kind: draft.kind }, controller.signal);
        if (controller.signal.aborted || request.current !== controller) return;
        const inspected = 'inspection' in result ? result.inspection : result;
        setInspection(inspected);
        if (autofilledSelection.current !== selection) {
          if (inspected.metadata) setDraft(draftFromMetadata(inspected.metadata));
          else if (inspected.identity) setDraft(current => ({ ...current, id: inspected.identity?.id ?? current.id, version: inspected.identity?.version ?? current.version, details: JSON.stringify({ plugin_kind: inspected.identity?.kind }) }));
          autofilledSelection.current = selection;
        }
        setStep(2);
      } catch (reason) { if (!controller.signal.aborted) setError(publicationErrorMessage(reason, '无法准备上传内容')); }
      finally { if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setPending(false); } }
      return;
    }
    if (step === 2) {
      try {
        const metadata = createMarketplacePublishEntry(draft, 'pending');
        if (!selection) throw new Error('请重新选择上传内容');
        const controller = new AbortController();
        request.current = controller;
        setPending(true);
        try {
          const result = await prepare({ selection, kind: draft.kind, metadata }, controller.signal);
          if (controller.signal.aborted || request.current !== controller) return;
          if (!('inspection' in result)) throw new Error('未获得最终上传文件');
          setPrepared(result);
          setInspection(result.inspection);
        } catch (reason) { if (controller.signal.aborted) return; throw reason; }
        finally { if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setPending(false); } }
        setStep(3);
      } catch (reason) {
        setError(publicationErrorMessage(reason, '请检查市场元数据'));
      }
    }
  }

  async function publish() {
    if (pending || completed || (request.current && !request.current.signal.aborted)) return;
    if (!prepared) {
      setError('请先选择要上传的包或资源文件');
      setStep(1);
      return;
    }
    let validatedDraft: ReturnType<typeof createMarketplacePublishEntry>;
    try {
      validatedDraft = createMarketplacePublishEntry(draft, 'pending');
    } catch (reason) {
      setError(publicationErrorMessage(reason, '请检查市场元数据'));
      setStep(2);
      return;
    }

    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    publishing.current = true;
    setPending(true);
    setFeedback(null);
    setError(null);
    setNotice(null);
    setUncertain(false);
    try {
      const source = marketplace.currentUrl();
      const resource = await marketplace.upload(prepared.file, draft.kind, controller.signal, source);
      controller.signal.throwIfAborted();
      if (resource.sha256 !== prepared.sha256) throw new Error('上传后的 SHA-256 与最终文件不一致，已停止发布');
      const entry = createMarketplacePublishEntry(draft, resource.sha256);
      await marketplace.publish(entry, controller.signal, source);
      controller.signal.throwIfAborted();
      setFeedback(`已上传并发布「${validatedDraft.name}」${validatedDraft.version}`);
      setCompleted(true);
      publishing.current = false;
      setPending(false);
      try {
        await onPublished();
      } catch {
        if (request.current === controller && !controller.signal.aborted)
          setNotice('发布已完成，目录刷新时出现问题，请手动刷新市场目录。');
      }
    } catch (reason) {
      if (request.current === controller && !controller.signal.aborted) {
        setError(publicationErrorMessage(reason, '上传发布失败'));
        setUncertain(true);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        publishing.current = false;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  function cancel() {
    const controller = request.current;
    if (!controller) return;
    const wasPublishing = publishing.current;
    request.current = null;
    publishing.current = false;
    controller.abort();
    setPending(false);
    setError(null);
    setNotice(wasPublishing ? '已取消当前发布等待。' : '已取消检查和打包。');
    setUncertain(wasPublishing);
  }

  return (
    <Dialog open={open && visible} onOpenChange={close}>
      <DialogContent className="max-h-[calc(100vh-2rem)] w-full max-w-[min(56rem,100vw-2rem)] grid-rows-[auto_auto_minmax(0,1fr)_auto] max-[900px]:max-h-[calc(100vh-1rem)] max-[900px]:max-w-[calc(100vw-1rem)]" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>上传资源并发布</DialogTitle>
          <DialogDescription>
            当前市场：<span className="font-mono">{marketplace.currentUrl()}</span>
          </DialogDescription>
          {modeSelector}
        </DialogHeader>
        <MarketplaceUploadSteps current={step} />
        <form
          className="min-h-0 overflow-y-auto px-0.5 py-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (step === 3) void publish();
            else void nextStep();
          }}
        >
          {(step === 1 || step === 2) && (
            <MarketplaceUploadForm
              step={step}
              draft={draft}
              selection={selection}
              disabled={pending || completed}
              onSelectionChange={(nextSelection) => {
                if (request.current || completed) return;
                autofilledSelection.current = null;
                setSelection(nextSelection);
                setDraft(current => emptyMarketplaceUploadDraft(current.kind));
                setInspection(null);
                setPrepared(null);
                setError(null);
                setNotice(null);
                setUncertain(false);
              }}
              onDraftChange={updateDraft}
            />
          )}
          {step === 3 && <MarketplaceUploadReviewStep draft={draft} file={prepared?.file ?? null} inspection={inspection} sha256={prepared?.sha256 ?? null} />}
          {pending && <p role="status">{step === 3 ? '正在上传发布…' : '正在检查和打包…'}<Button type="button" variant="outline" onClick={cancel}>取消当前操作</Button></p>}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          {feedback && (
            <p className="text-sm text-success flex items-center gap-2 [&_svg]:size-4" role="status">
              <CheckCircle2 />
              {feedback}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {uncertain && <p className="text-sm text-muted-foreground">
            已上传资源可在重试时复用。市场目录提交可能已完成，请先刷新目录确认；取消等待或请求失败不表示服务器已经回滚。
          </p>}
        </form>
        <DialogFooter className="mt-2">
          {completed ? (
            <Button type="button" onClick={() => close(false)}>
              完成
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  if (step === 1) close(false);
                  else if (step === 2) setStep(1);
                  else setStep(2);
                }}
              >
                {step === 1 ? '取消' : <ArrowLeft />}
                {step === 1 ? '' : '上一步'}
              </Button>
              {step < 3 ? (
                <Button type="button" disabled={pending} onClick={() => void nextStep()}>
                  下一步
                  <ArrowRight />
                </Button>
              ) : (
                <Button type="button" disabled={pending} onClick={() => void publish()}>
                  <CloudUpload />
                  {pending ? '上传发布中…' : '确认上传并发布'}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
