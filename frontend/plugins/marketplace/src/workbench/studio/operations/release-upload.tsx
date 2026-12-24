import { Button } from '../../ui.tsx';
import type { MarketplaceServices } from '../../services.ts';
import { useReleaseUpload } from '../../components/ReleaseUploadDialog/use-release-upload.ts';
import { Feedback, FileField, OperationFrame } from './frame.tsx';
import { UploadMetadata } from './metadata.tsx';

const stages = { checking: '正在检查完整包', uploading: '正在上传资源', manifest: '正在提交发布清单', catalog: '正在发布市场条目', complete: '发布完成' };

export function ReleaseOperation({ services, options, visible, onClose, onPublished, onLegacy }: {
  options: import('../../classification.ts').PluginClassification | undefined;
  services: MarketplaceServices; visible: boolean; onClose(): void; onPublished(): void; onLegacy(): void;
}) {
  const upload = useReleaseUpload({ open: true, visible, marketplace: services.marketplace, onOpenChange: (open) => { if (!open) onClose(); }, onPublished });
  const plan = upload.plan;
  return <OperationFrame title="发布完整功能插件" description="组件、工具和市场条目将一并发布。" steps={['选择 ZIP', '核对资料', '上传发布', '发布结果']}
    headerAction={<Button type="button" variant="ghost" size="sm" disabled={upload.pending} onClick={onLegacy} className="h-auto whitespace-normal text-primary">切换到独立组件或资源</Button>}
    current={upload.result ? 3 : upload.pending && plan ? 2 : plan ? 1 : 0} visible={visible} busy={upload.pending} onClose={onClose}
    footer={upload.pending ? <Button variant="outline" onClick={upload.cancel}>取消当前操作</Button> : upload.result ? <Button onClick={onClose}>完成</Button> : <><Button variant="outline" onClick={onClose}>取消</Button><Button variant={plan ? 'outline' : 'default'} onClick={() => void upload.inspect()}>{plan ? '重新检查' : '检查 ZIP'}</Button>{plan && <Button onClick={() => void upload.publish()}>确认上传并发布</Button>}</>}>
    {upload.result && <section role="status" className="mb-5 space-y-2 border-b border-border pb-5 text-[12px] leading-5">
      <h3 className="text-[15px] font-medium text-success">已发布「{plan?.manifest.name}」v{plan?.manifest.version}</h3>
      <p>1 个插件条目 · {upload.result.resourceCount} 项资源（复用 {upload.result.reusedCount} 项）</p>
      <p className="text-muted-foreground">发布来源：{upload.result.source}</p>
      <p className="break-all font-mono text-[11px] text-muted-foreground">在线清单 SHA-256：{upload.result.manifestSha256}</p>
    </section>}
    <FileField label="选择完整插件包" accept=".zip" file={upload.file} disabled={upload.pending || !!upload.result} onFile={upload.selectFile} />
    {plan && <>
      <section className="my-5 border-y border-border py-4">
        <h3 className="text-[15px] font-medium">{plan.manifest.name} <span className="ml-2 text-[12px] font-normal text-muted-foreground">v{plan.manifest.version}</span></h3>
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">{plan.manifest.id}</p>
        <dl className="my-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,132px),1fr))] gap-3 text-[12px] leading-5 text-muted-foreground [&_dd]:font-medium [&_dd]:text-body">
          <div><dt>组件</dt><dd>{plan.manifest.components.length} 项</dd></div>
          <div><dt>配套工具</dt><dd>{plan.manifest.tools.length} 项</dd></div>
          <div><dt>本地资源</dt><dd>{plan.resources.length} 项 · {plan.totalResourceBytes.toLocaleString('zh-CN')} 字节</dd></div>
          <div><dt>远端资源</dt><dd>{plan.remoteResources?.length ?? 0} 项</dd></div>
        </dl>
        <p className="text-[12px] leading-5 text-muted-foreground">修改标识、名称、版本或完整描述需重新打包。</p>
        <details className="mt-3 text-[12px] leading-5 text-muted-foreground"><summary className="cursor-pointer text-primary">组件、工具与文件摘要</summary><p className="mt-3 whitespace-pre-wrap leading-5">{plan.manifest.description}</p>
          <ul className="mt-3 divide-y divide-border">{plan.manifest.components.map((component) => <li className="py-3" key={`${component.kind}:${component.id}`}><p>{component.id} · {component.kind === 'server' ? '服务器组件' : '浏览器组件'} · {component.version}</p>{component.variants.map((variant) => <p key={variant.path} className="mt-1 text-muted-foreground">{variant.platform} · {variant.size.toLocaleString('zh-CN')} 字节</p>)}</li>)}{plan.manifest.tools.map((tool) => <li className="py-3" key={tool.id}><p>{tool.id} · {tool.version} · {tool.required ? '必需' : '可选'}</p>{tool.variants.map((variant) => <p key={variant.path} className="mt-1 text-muted-foreground">{variant.platform} · {variant.size.toLocaleString('zh-CN')} 字节</p>)}</li>)}</ul>
          <p className="mt-3 break-all font-mono text-[11px]">清单 SHA-256：{plan.manifestSha256}</p>
          <ul className="mt-3 space-y-2">{plan.resources.map((resource) => <li key={resource.path} className="text-[11px]"><p>{resource.path} · {resource.size.toLocaleString('zh-CN')} 字节</p><p className="break-all font-mono text-muted-foreground">{resource.sha256}</p></li>)}</ul>
        </details>
        <details className="mt-3 text-[12px] leading-5 text-muted-foreground"><summary className="cursor-pointer text-primary">用户输入（{plan.manifest.requirements.length}）</summary>{plan.manifest.requirements.length ? <ul className="mt-3 divide-y divide-border">{plan.manifest.requirements.map((requirement) => <li key={`${requirement.component_id}:${requirement.config_pointer}`} className="py-3"><p>{requirement.title} · {requirement.required ? '必填' : '选填'}{requirement.sensitive ? ' · 敏感信息，安装后配置' : ''}</p><p className="mt-1 whitespace-pre-wrap leading-5 text-muted-foreground">{requirement.description}</p><p className="mt-1 break-all font-mono text-[11px]">{requirement.component_id} · {requirement.config_pointer}</p>{!!requirement.any_of?.length && <p className="mt-1">也可任选以下路径之一：{requirement.any_of.join('、')}</p>}</li>)}</ul> : <p className="mt-3">未声明额外输入。</p>}</details>
      </section>
      <UploadMetadata options={options} marketplace={services.marketplace} draft={upload.draft} disabled={upload.pending || !!upload.result} onChange={upload.updateDraft} release />
    </>}
    {upload.progress && <div role="status" className="mt-5 space-y-2 text-[12px] text-primary"><p>{stages[upload.progress.stage]}</p><progress aria-label="完整发布进度" className="h-1 w-full accent-primary" max={Math.max(1, upload.progress.totalBytes)} value={upload.progress.completedBytes} /><p className="text-[11px] text-muted-foreground">{upload.progress.completedResources} / {upload.progress.totalResources} 项 · {upload.progress.completedBytes.toLocaleString('zh-CN')} / {upload.progress.totalBytes.toLocaleString('zh-CN')} 字节</p>{upload.progress.current && <p className="break-all text-[11px] text-muted-foreground">{upload.progress.current}</p>}</div>}
    <Feedback error={upload.error} message={upload.notice} />
    {upload.uncertain && <p role="status" className="mt-3 text-[12px] leading-5 text-[color-mix(in_srgb,var(--warning)_55%,var(--foreground))]">提交可能已完成，请先刷新市场确认。取消等待不代表服务器回滚，重试可复用已上传资源。</p>}
  </OperationFrame>;
}
