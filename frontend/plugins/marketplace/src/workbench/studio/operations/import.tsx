import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../../ui.tsx';
import { errorLogId, useSnapshot } from '../../hooks.ts';
import type { MarketplaceServices } from '../../services.ts';
import { localImportPorts, previewLocalImport, submitLocalImportWithResult } from '../../local-import/actions.ts';
import { parseLocalToolManifest, readImportJson } from '../../local-import/rules.ts';
import type { ImportedPluginDebugTarget, LocalImportKind, LocalImportPreview, LocalToolManifest } from '../../local-import/types.ts';
import { localImportDebugUnavailableReason, openImportedPluginDebugger } from '../../local-import/debugger.ts';
import { directorySelection } from '../../upload-preparation/directory.ts';
import type { UploadSelection } from '../../upload-preparation/index.ts';
import { Feedback, Field, FileField, OperationFrame, fieldClass } from './frame.tsx';

export function ImportOperation({ services, visible, onClose, onImported }: {
  services: MarketplaceServices; visible: boolean; onClose(): void; onImported(): void;
}) {
  const [kind, setKind] = useState<LocalImportKind>('plugin');
  const [file, setFile] = useState<File | null>(null);
  const [selection, setSelection] = useState<UploadSelection | null>(null);
  const [manifestFile, setManifestFile] = useState<File | null>(null);
  const [manifest, setManifest] = useState<LocalToolManifest | null>(null);
  const [moduleId, setModuleId] = useState('');
  const [preview, setPreview] = useState<LocalImportPreview | null>(null);
  const [pending, setPending] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');
  const [logId, setLogId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [debugAfter, setDebugAfter] = useState(false);
  const [debugTarget, setDebugTarget] = useState<ImportedPluginDebugTarget | null>(null);
  const [debugRetry, setDebugRetry] = useState(false);
  const request = useRef<AbortController | null>(null);
  const debugSource = useMemo(() => ({
    snapshot: () => localImportDebugUnavailableReason(services),
    subscribe: (listener: (reason: string | null) => void) => services.context.extensions?.subscribeEvent('host.plugins.changed', () => listener(localImportDebugUnavailableReason(services))) ?? (() => undefined),
  }), [services]);
  const unavailable = useSnapshot(debugSource);
  const progressSource = useMemo(() => ({ snapshot: services.installations.progressSnapshot,
    subscribe: (listener: (value: ReturnType<typeof services.installations.progressSnapshot>) => void) => services.installations.subscribeProgress(() => listener(services.installations.progressSnapshot())) }), [services]);
  const progress = useSnapshot(progressSource);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  useEffect(() => { if (!visible && request.current) cancel('页面已隐藏，已停止等待；请先查询安装目录确认提交结果。'); }, [visible]);

  function invalidate() { setPreview(null); setError(''); setLogId(null); setMessage(''); setCompleted(false); setDebugTarget(null); setDebugRetry(false); }
  function cancel(feedback = '已取消等待。提交可能已生效，请刷新实际状态后再操作。') {
    request.current?.abort(); request.current = null; setPending(false); setPreview(null); setMessage(feedback);
  }
  async function debug(target: ImportedPluginDebugTarget, controller: AbortController) {
    try {
      await openImportedPluginDebugger(services, target, controller.signal);
      if (request.current === controller && !controller.signal.aborted) { setDebugRetry(false); onClose(); }
    } catch (reason) {
      if (request.current === controller && !controller.signal.aborted) { setDebugRetry(true); setError(`插件已导入，调试器未打开：${reason instanceof Error ? reason.message : '请重试'}`); setLogId(errorLogId(reason)); }
    }
  }
  async function run(action: 'manifest' | 'preview' | 'import' | 'debug') {
    if (request.current || pending || completed && action !== 'debug') return;
    const controller = new AbortController(); request.current = controller; setPending(true); setError(''); setLogId(null);
    if (action !== 'debug') setMessage('');
    try {
      if (action === 'debug') {
        if (!debugTarget) throw new Error('没有本次导入的调试目标');
        await debug(debugTarget, controller);
      } else if (action === 'manifest') {
        if (!manifestFile) throw new Error('请先选择工具清单 JSON');
        const result = parseLocalToolManifest(await readImportJson(manifestFile, controller.signal));
        controller.signal.throwIfAborted(); setManifest(result); setModuleId(result.modules[0]?.id ?? ''); setPreview(null);
      } else if (action === 'preview') {
        if (!file) throw new Error('请先选择本地文件');
        const result = await previewLocalImport(localImportPorts(services), { kind, file, manifest, moduleId, ...(selection ? { selection } : {}) }, controller.signal);
        controller.signal.throwIfAborted(); setPreview(result);
      } else {
        if (!preview) throw new Error('请先检查导入内容');
        const result = await submitLocalImportWithResult(localImportPorts(services), preview, controller.signal);
        controller.signal.throwIfAborted(); setMessage(result.message); setCompleted(true); setDebugTarget(result.debugTarget); onImported();
        if (debugAfter && result.debugTarget) await debug(result.debugTarget, controller);
      }
    } catch (reason) {
      if (request.current === controller && !controller.signal.aborted) { setError(reason instanceof Error ? reason.message : '本地导入失败'); setLogId(errorLogId(reason)); if (action === 'import') setPreview(null); }
    } finally { if (request.current === controller) { request.current = null; if (!controller.signal.aborted) setPending(false); } }
  }

  return <OperationFrame title="从本地导入" description="选择内容，核对安装目标，再确认导入。" steps={['选择内容', '检查目标', '导入结果']}
    current={completed ? 2 : preview ? 1 : 0} visible={visible} onClose={onClose} footer={completed ? <>
      {debugRetry && <Button variant="outline" disabled={pending || !!unavailable} onClick={() => void run('debug')}>重试打开调试器</Button>}
      <Button onClick={onClose}>完成</Button></> : <>
      <Button variant="outline" onClick={onClose}>关闭</Button>
      {pending ? <Button variant="outline" onClick={() => cancel()}>取消当前等待</Button> : <Button disabled={!file || kind === 'tool' && (!manifest || !moduleId)} onClick={() => void run(preview ? 'import' : 'preview')}>{preview ? '确认导入' : '检查导入内容'}</Button>}</>}>
    <div className="space-y-5">
      <Field label="导入类型"><select aria-label="导入类型" className={fieldClass} value={kind} disabled={pending || completed} onChange={(event) => {
        const value = event.target.value; if (value !== 'plugin' && value !== 'tool' && value !== 'config') return;
        setKind(value); setFile(null); setSelection(null); setManifestFile(null); setManifest(null); setModuleId(''); setDebugAfter(false); invalidate();
      }}><option value="plugin">插件 · 清单文件夹 / ZIP / TGZ</option><option value="tool">工具包 · ZIP 与工具清单</option><option value="config">配置 · DeviceForge JSON</option></select></Field>
      <FileField label={kind === 'plugin' ? '选择插件便携包' : kind === 'tool' ? '选择工具 ZIP' : '选择配置 JSON'} file={file}
        accept={kind === 'plugin' ? '.zip,.tgz,.tar.gz' : kind === 'tool' ? '.zip' : '.json'} disabled={pending || completed}
        onFile={(value) => { setFile(value); setSelection(null); invalidate(); }} />
      {kind === 'plugin' && <>
        <FileField label="选择插件文件夹" directory disabled={pending || completed} onFile={(_file, files) => {
          try { const next = directorySelection([...files]); const first = next.files[0]; if (!first) throw new Error('请选择非空插件文件夹'); setSelection(next); setFile(first.file); invalidate(); }
          catch (reason) { setError(reason instanceof Error ? reason.message : '无法读取文件夹'); }
        }} />
        {selection && <p className="text-[11px] text-muted-foreground">{selection.name} · {selection.files.length} 个文件</p>}
        <label className="flex items-start gap-2.5 text-[12px] text-body"><input type="checkbox" className="mt-0.5 accent-primary" checked={debugAfter} disabled={pending || completed || !!unavailable} onChange={(event) => setDebugAfter(event.target.checked)} /><span>导入后调试此插件{unavailable && <span className="mt-1 block text-[11px] text-muted-foreground">{unavailable}</span>}</span></label>
      </>}
      {kind === 'tool' && <>
        <FileField label="选择工具清单 JSON" file={manifestFile} accept=".json" disabled={pending || completed} onFile={(value) => { setManifestFile(value); setManifest(null); setModuleId(''); invalidate(); }} />
        <Button variant="outline" disabled={!manifestFile || pending || completed} onClick={() => void run('manifest')}>读取工具清单</Button>
        {manifest && <Field label="要导入的工具模块"><select className={fieldClass} value={moduleId} disabled={pending || completed} onChange={(event) => { setModuleId(event.target.value); invalidate(); }}>{manifest.modules.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.version}</option>)}</select></Field>}
      </>}
      {kind === 'config' && <p className="text-[12px] leading-5 text-muted-foreground">支持业务配置区与已安装服务器插件配置。提交时核对修订，拒绝覆盖并发修改；预览不展开配置内容。</p>}
      {preview && <section role="status" className="border-t border-border pt-5 text-[12px] leading-6"><h3 className="text-[14px] font-medium">{preview.target}</h3><p className="mt-1 text-body">{preview.summary}</p><dl className="mt-3 grid grid-cols-[80px_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted-foreground"><dt>文件</dt><dd>{preview.file.name}</dd><dt>大小</dt><dd>{preview.file.size.toLocaleString('zh-CN')} 字节</dd><dt>{preview.kind === 'config' ? '预期修订' : 'SHA-256'}</dt><dd className="break-all font-mono text-[11px]">{preview.kind === 'config' ? preview.revision : preview.sha256}</dd></dl>{preview.kind === 'tool' && <p className="mt-3">工具平台与设备运行条件仍需核对。</p>}</section>}
      {pending && preview?.kind === 'release' && progress && <div className="text-[11px] text-muted-foreground" role="status">安装任务：{progress.status}{progress.progress && ` · ${progress.progress.completed_bytes.toLocaleString('zh-CN')} 字节`}</div>}
      <Feedback error={error} logId={logId} message={message} pending={pending ? completed ? '正在打开调试器…' : '正在处理本地导入…' : null} />
    </div>
  </OperationFrame>;
}
