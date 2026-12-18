import { Button } from '../../ui.tsx';
import type { MarketplaceServices } from '../../services.ts';
import { directorySelection } from '../../upload-preparation/directory.ts';
import { Feedback, Field, FileField, OperationFrame, fieldClass } from './frame.tsx';
import { UploadMetadata } from './metadata.tsx';
import { useStudioUpload } from './use-upload.ts';

export function ComponentUploadOperation({ services, visible, onClose, onPublished, onRelease }: {
  services: MarketplaceServices; visible: boolean; onClose(): void; onPublished(): void; onRelease(): void;
}) {
  const upload = useStudioUpload(services.marketplace, visible, onPublished);
  return <OperationFrame title="上传资源并发布" description="准备最终文件，填写市场资料，再提交发布。" steps={['选择内容', '市场资料', '核对发布', '发布结果']}
    current={upload.completed ? 3 : upload.step} visible={visible} busy={upload.pending} onClose={onClose}
    footer={upload.pending ? <Button variant="outline" onClick={upload.cancel}>取消当前操作</Button> : upload.completed ? <Button onClick={onClose}>完成</Button> : <>
      <Button variant="outline" onClick={() => upload.step === 0 ? onClose() : upload.setStep(upload.step - 1)}>{upload.step === 0 ? '取消' : '上一步'}</Button>
      <Button onClick={() => void (upload.step === 2 ? upload.publish() : upload.next())}>{upload.step === 2 ? '确认上传并发布' : '下一步'}</Button>
    </>}>
    <div className="mb-5 flex flex-wrap items-center gap-2 text-[12px]"><button type="button" disabled={upload.pending} onClick={onRelease} className="rounded-md px-3 py-2 text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-primary">完整功能插件</button><span className="rounded-md bg-accent px-3 py-2 font-medium text-primary">独立组件或其他资源</span></div>
    {upload.step === 0 && <div className="space-y-5">
      <Field label="资源类型"><select aria-label="资源类型" className={fieldClass} value={upload.draft.kind} disabled={upload.pending || upload.completed} onChange={(event) => { const value = event.target.value; if (value === 'plugin' || value === 'tool' || value === 'config' || value === 'distribution' || value === 'resource') upload.changeKind(value); }}><option value="plugin">插件</option><option value="tool">工具</option><option value="config">配置</option><option value="distribution">分发包</option><option value="resource">内部资源</option></select></Field>
      <FileField label="选择包或资源文件" file={upload.selection?.mode === 'file' ? upload.selection.files[0]?.file ?? null : null} disabled={upload.pending} onFile={(file) => upload.select(file ? { mode: 'file', name: file.name, files: [{ path: file.name, file }] } : null)} />
      <FileField label="已有 ZIP / TGZ" accept=".zip,.tgz,.tar.gz" file={upload.selection?.mode === 'archive' ? upload.selection.files[0]?.file ?? null : null} disabled={upload.pending} onFile={(file) => upload.select(file ? { mode: 'archive', name: file.name, files: [{ path: file.name, file }] } : null)} />
      <FileField label="选择清单文件夹" directory disabled={upload.pending} onFile={(_file, files) => { try { upload.select(directorySelection([...files])); } catch (reason) { upload.selectionFailed(reason); } }} />
      {upload.selection && <p className="text-[12px] text-muted-foreground">{upload.selection.name} · {upload.selection.files.length} 个文件</p>}
    </div>}
    {upload.step === 1 && <UploadMetadata draft={upload.draft} disabled={upload.pending || upload.completed} onChange={upload.update} />}
    {upload.step === 2 && <section className="space-y-4"><h3 className="text-[18px] font-medium">{upload.draft.name}</h3><p className="text-[13px] leading-6 text-body">{upload.draft.summary}</p><dl className="grid grid-cols-[90px_minmax(0,1fr)] gap-x-3 gap-y-3 border-y border-border py-5 text-[12px] text-muted-foreground"><dt>条目标识</dt><dd className="break-all font-mono text-[11px]">{upload.draft.id}</dd><dt>版本</dt><dd>{upload.draft.version}</dd><dt>最终文件</dt><dd>{upload.prepared?.file.name}</dd><dt>文件大小</dt><dd>{upload.prepared?.file.size.toLocaleString('zh-CN')} 字节</dd><dt>包含内容</dt><dd>{upload.inspection?.files.length ?? 0} 个文件</dd><dt>SHA-256</dt><dd className="break-all font-mono text-[10px]">{upload.prepared?.sha256}</dd><dt>市场来源</dt><dd className="break-all">{services.marketplace.currentUrl()}</dd></dl>
      {!!upload.inspection?.excluded.length && <details className="text-[11px] text-muted-foreground"><summary className="cursor-pointer">已排除 {upload.inspection.excluded.length} 个文件</summary><ul className="mt-2 space-y-1">{upload.inspection.excluded.map((path) => <li key={path} className="break-all">{path}</li>)}</ul></details>}
    </section>}
    <Feedback error={upload.error} message={upload.message} pending={upload.pending ? upload.step === 2 ? '正在上传并发布…' : '正在检查和打包…' : null} />
    {upload.uncertain && <p className="mt-3 text-[12px] leading-5 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">目录提交可能已经完成，请先刷新确认。取消等待不代表服务器回滚，已上传资源可在重试时复用。</p>}
  </OperationFrame>;
}
