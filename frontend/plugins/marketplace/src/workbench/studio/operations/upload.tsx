import { Button } from '../../ui.tsx';
import type { MarketplaceServices } from '../../services.ts';
import { directorySelection } from '../../upload-preparation/directory.ts';
import { Feedback, Field, FileField, OperationFrame, fieldClass } from './frame.tsx';
import { UploadMetadata } from './metadata.tsx';
import { useStudioUpload } from './use-upload.ts';

export function ComponentUploadOperation({ services, options, visible, onClose, onPublished, onRelease }: {
  options: import('../../classification.ts').PluginClassification | undefined;
  services: MarketplaceServices; visible: boolean; onClose(): void; onPublished(): void; onRelease(): void;
}) {
  const upload = useStudioUpload(services.marketplace, visible, onPublished);
  return <OperationFrame title="发布独立组件或资源" description={upload.completed ? '核对发布来源和最终文件。' : upload.selection ? '切换发布方式会清空当前资料。' : '文件、压缩包和清单文件夹任选其一。'} steps={['选择内容', '市场资料', '核对发布', '发布结果']}
    headerAction={<Button type="button" variant="ghost" size="sm" disabled={upload.pending} onClick={onRelease} className="h-auto whitespace-normal text-primary">切换到完整功能插件</Button>}
    current={upload.completed ? 3 : upload.step} visible={visible} busy={upload.pending} onClose={onClose}
    footer={upload.pending ? <Button variant="outline" onClick={upload.cancel}>取消当前操作</Button> : upload.completed ? <Button onClick={onClose}>完成</Button> : <>
      <Button variant="outline" onClick={() => upload.step === 0 ? onClose() : upload.setStep(upload.step - 1)}>{upload.step === 0 ? '取消' : '上一步'}</Button>
      <Button onClick={() => void (upload.step === 2 ? upload.publish() : upload.next())}>{upload.step === 2 ? '确认上传并发布' : '下一步'}</Button>
    </>}>
    {upload.step === 0 && <div className="space-y-4">
      <Field label="资源类型"><select aria-label="资源类型" className={fieldClass} value={upload.draft.kind} disabled={upload.pending || upload.completed} onChange={(event) => { const value = event.target.value; if (value === 'plugin' || value === 'tool' || value === 'config' || value === 'distribution' || value === 'resource') upload.changeKind(value); }}><option value="plugin">插件</option><option value="tool">工具</option><option value="config">配置</option><option value="distribution">分发包</option><option value="resource">内部资源</option></select></Field>
      <div className="grid min-w-0 gap-3">
        <FileField label="包或资源文件" file={upload.selection?.mode === 'file' ? upload.selection.files[0]?.file ?? null : null} disabled={upload.pending} onFile={(file) => upload.select(file ? { mode: 'file', name: file.name, files: [{ path: file.name, file }] } : null)} />
        <FileField label="已有压缩包" accept=".zip,.tgz,.tar.gz" file={upload.selection?.mode === 'archive' ? upload.selection.files[0]?.file ?? null : null} disabled={upload.pending} onFile={(file) => upload.select(file ? { mode: 'archive', name: file.name, files: [{ path: file.name, file }] } : null)} />
        <FileField label="清单文件夹" directory disabled={upload.pending} onFile={(_file, files) => { try { upload.select(directorySelection([...files])); } catch (reason) { upload.selectionFailed(reason); } }} />
      </div>
      {upload.selection?.mode === 'directory' && <p role="status" className="text-[12px] text-muted-foreground">{upload.selection.name} · {upload.selection.files.length} 个文件</p>}
    </div>}
    {upload.step === 1 && <UploadMetadata options={options} marketplace={services.marketplace} draft={upload.draft} disabled={upload.pending || upload.completed} onChange={upload.update} />}
    {upload.step === 2 && <section className="space-y-4">
      <div>
        <h3 className="text-[18px] font-medium">{upload.draft.name} <span className="ml-2 font-mono text-[13px] font-normal text-muted-foreground">{upload.draft.version}</span></h3>
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">{upload.draft.id}</p>
        <p className="mt-3 text-[13px] leading-6 text-body">{upload.draft.summary}</p>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 border-y border-border py-4 text-[12px] leading-5 text-body [&_dt]:text-muted-foreground">
        <dt>市场来源</dt><dd>{services.marketplace.currentUrl()}</dd>
        <dt>最终文件</dt><dd>{upload.prepared?.file.name}<span className="block text-muted-foreground">{upload.prepared?.file.size.toLocaleString('zh-CN')} 字节 · {upload.inspection?.files.length ?? 0} 个文件</span></dd>
        <dt>SHA-256</dt><dd className="break-all font-mono text-[11px]">{upload.prepared?.sha256}</dd>
      </dl>
      {!!upload.inspection?.excluded.length && <details className="text-[11px] text-muted-foreground"><summary className="cursor-pointer">已排除 {upload.inspection.excluded.length} 个文件</summary><ul className="mt-2 space-y-1">{upload.inspection.excluded.map((path) => <li key={path} className="break-all">{path}</li>)}</ul></details>}
    </section>}
    <Feedback error={upload.error} message={upload.message} pending={upload.pending ? upload.step === 2 ? '正在上传并发布…' : '正在检查和打包…' : null} />
    {upload.uncertain && <p role="status" className="mt-3 text-[12px] leading-5 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">提交可能已完成，请先刷新市场确认。取消等待不代表服务器回滚，重试可复用已上传资源。</p>}
  </OperationFrame>;
}
