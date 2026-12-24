import { hostUi } from '@deviceforge/plugin-sdk';
import { memo, useEffect, useId, useState } from 'react';
import type { HostContext } from '@deviceforge/plugin-sdk';
import { createAnalysisServices } from './services.ts';
const { Button } = hostUi();
const { Input } = hostUi();
const { Label } = hostUi();
const { Tabs, TabsList, TabsTrigger } = hostUi();
const {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} = hostUi();
const {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} = hostUi();
import type { DexInspection, DexScanResult } from './dex-analysis/index.ts';
import type {
  MsgpackConversionResult,
  MsgpackFilter,
  MsgpackPage,
} from './msgpack/index.ts';
const { JsonResult } = hostUi();
import { AnalysisField as Field } from './field.tsx';
import { OperationNotice, useOperationAvailable } from '@deviceforge/business-kit/react';
import { ActionFeedback } from '@deviceforge/business-kit/react';
import { useAction } from '@deviceforge/business-kit/react';
import type { AnalysisServices } from './services.ts';

const tabClass = '-mb-px h-[54px] flex-none border-b-[3px] px-[18px] text-[16px] font-normal text-muted-foreground data-[state=active]:border-studio-black data-[state=active]:font-bold data-[state=active]:text-studio-black @max-[400px]/analysis:px-2';
const primaryAction = 'h-[42px] max-w-full justify-start rounded-lg bg-studio-black text-[14px] font-bold text-white hover:bg-studio-black/90';

function DexStatistics({ result }: { result: DexInspection }) {
  const metrics = [
    ['DEX 版本', result.version],
    ['文件大小（字节）', result.file_size],
    ['已定义的类', result.counts.defined_classes],
    ['字符串', result.counts.strings],
    ['类型', result.counts.types],
    ['方法', result.counts.methods],
  ] as const;
  return (
    <div data-feedback="panel" className="mt-5">
      <dl className="grid grid-cols-2 gap-y-[26px] @min-[440px]/analysis-tool:grid-cols-3">
        {metrics.map(([label, value]) => (
          <div key={label} className="min-w-0 pr-2">
            <dt className="text-[14px] leading-6 text-muted-foreground">{label}</dt>
            <dd className="font-mono text-[26px] leading-[44px] font-bold wrap-anywhere @min-[640px]/analysis-tool:text-[32px]">{value}</dd>
          </div>
        ))}
      </dl>
      <dl className="mt-3 flex flex-wrap gap-x-8 text-[14px] leading-[22px] text-muted-foreground">
        <div className="flex gap-2.5"><dt>方法签名</dt><dd>{result.counts.prototypes}</dd></div>
        <div className="flex gap-2.5"><dt>字段</dt><dd>{result.counts.fields}</dd></div>
      </dl>
    </div>
  );
}

function DexSection({ services, artifactId }: { services: AnalysisServices; artifactId: string }) {
  const action = useAction();
  const [result, setResult] = useState<DexInspection | DexScanResult | null>(null);
  const [name, setName] = useState('');
  const [packagePath, setPackagePath] = useState('');
  const [className, setClassName] = useState('');
  const inspectAvailable = useOperationAvailable(services, 'plugin.dex-analysis.inspect');
  const scanAvailable = useOperationAvailable(services, 'plugin.dex-analysis.scan_sdks');
  useEffect(() => {
    action.reset();
    setResult(null);
  }, [artifactId, action.reset]);
  return (
    <div className="min-w-0">
      <OperationNotice services={services} operation="plugin.dex-analysis.inspect" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[28px] leading-[42px] font-bold">DEX 文件分析</h2>
        <Button
          className={`${primaryAction} w-40`}
          disabled={!artifactId || !inspectAvailable || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              await services.dex.refreshOperations(signal);
              const response = await services.dex.inspect({ artifact_id: artifactId }, signal);
              if (!signal.aborted) setResult(response.data);
              return response;
            }, { key: 'inspect', pending: '正在读取文件统计…' });
          }}
        >
          {action.isPending('inspect') ? '正在读取…' : '读取文件统计'}
        </Button>
      </div>
      {result && <DexStatistics result={result} />}
      <h3 className="mt-4 border-t border-studio-tag pt-[17px] text-[19px] leading-[30px] font-bold">检查 SDK 线索</h3>
      <OperationNotice services={services} operation="plugin.dex-analysis.scan_sdks" />
      <div className="mt-2.5 grid grid-cols-1 items-start gap-4 @md/analysis-tool:grid-cols-2 @min-[30rem]/analysis-tool:grid-cols-[34%_minmax(0,1fr)]">
        <Field label="SDK 名称" value={name} onChange={setName} />
        <Field
          label="SDK 包路径"
          value={packagePath}
          onChange={setPackagePath}
          placeholder="com.example.sdk"
        />
      </div>
      <div className="mt-4 grid grid-cols-1 items-end gap-4 @md/analysis-tool:mt-[29px] @md/analysis-tool:grid-cols-[minmax(0,1fr)_162px]">
        <Field label="类名（可选）" value={className} onChange={setClassName} />
        <Button
          className={`${primaryAction} mb-0.5 px-[11px]`}
          disabled={!artifactId || !name || !packagePath || !scanAvailable || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              await services.dex.refreshOperations(signal);
              const response = await services.dex.scanSdks(
                {
                  artifact_id: artifactId,
                  rules: [{ name, package_path: packagePath, class_name: className || null }],
                },
                signal,
              );
              if (!signal.aborted) setResult(response.data);
              return response;
            }, { key: 'scan', pending: '正在检查 SDK…' });
          }}
        >
          {action.isPending('scan') ? '正在检查…' : '检查 SDK 线索'}
        </Button>
      </div>
      <ActionFeedback {...action} />
      {result && (
        <div data-feedback="panel" className="mt-5 min-w-0 space-y-4 wrap-anywhere">
          {'findings' in result &&
            result.findings.map((finding) => (
              <div className="space-y-2 rounded-lg border border-border p-3" key={finding.rule.name}>
                <h3 className="text-[15px] font-semibold">{finding.rule.name}</h3>
                <p>
                  包路径{finding.package_found ? '已找到' : '未找到'} · 类名
                  {finding.class_found === null
                    ? '未指定'
                    : finding.class_found
                      ? '已找到'
                      : '未找到'}
                </p>
                <ul>
                  {finding.evidence.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          <JsonResult value={result} />
        </div>
      )}
    </div>
  );
}

// 输入筛选条件时复用上一页。复杂记录只预览字段，展开时再格式化完整内容。
const RecordValue = memo(function RecordValue({ record }: { record: MsgpackPage['records'][number] }) {
  if (record && typeof record === 'object') {
    const keys = Object.keys(record);
    if (keys.length > 5 || Object.values(record).some((item) =>
      (item !== null && typeof item === 'object') || (typeof item === 'string' && item.length > 80))) {
      return <div className="space-y-1 whitespace-normal wrap-anywhere">
        <span>{Array.isArray(record) ? record.length + ' 项' : keys.slice(0, 4).join(' · ') + (keys.length > 4 ? ' …' : '')}</span>
        <JsonResult value={record} />
      </div>;
    }
  }
  if (typeof record === 'string' && record.length > 120)
    return <div className="whitespace-normal wrap-anywhere">{record.slice(0, 80)}…<JsonResult value={record} /></div>;
  return <code className="whitespace-pre-wrap wrap-anywhere text-xs">{JSON.stringify(record)}</code>;
});

function MsgpackSection({
  services,
  artifactId,
}: {
  services: AnalysisServices;
  artifactId: string;
}) {
  const action = useAction();
  const download = useAction();
  const [conversion, setConversion] = useState<MsgpackConversionResult | null>(null);
  const [page, setPage] = useState<MsgpackPage | null>(null);
  const [offset, setOffset] = useState('0');
  const [limit, setLimit] = useState('50');
  const [field, setField] = useState('');
  const [value, setValue] = useState('');
  const [id, setId] = useState('');
  const [idType, setIdType] = useState<'text' | 'number'>('text');
  const [operator, setOperator] = useState<'equals' | 'contains' | 'greater' | 'less'>('equals');
  const [valueType, setValueType] = useState<'text' | 'number'>('text');
  const encode = useOperationAvailable(services, 'plugin.msgpack.encode');
  const decode = useOperationAvailable(services, 'plugin.msgpack.decode');
  const query = useOperationAvailable(services, 'plugin.msgpack.query');
  useEffect(() => {
    action.reset();
    download.reset();
    setConversion(null);
    setPage(null);
  }, [artifactId, action.reset, download.reset]);
  const read = (next: number) => {
    void action.run(async (signal) => {
      let filter: MsgpackFilter | undefined;
      if (field) {
        if (operator === 'contains') filter = { field, operator, value };
        else if (operator === 'greater' || operator === 'less')
          filter = { field, operator, value: Number(value) };
        else filter = { field, operator, value: valueType === 'number' ? Number(value) : value };
      }
      const response = await services.msgpack.page(
        {
          artifact_id: artifactId,
          offset: next,
          limit: Number(limit),
          ...(filter ? { filter } : {}),
        },
        signal,
      );
      if (!signal.aborted) {
        setPage(response.data);
        setOffset(String(next));
      }
      return response;
    }, { key: 'page', pending: '正在读取记录…' });
  };
  return (
    <div className="min-w-0 space-y-4 wrap-anywhere">
      <h2 className="sr-only">MessagePack</h2>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!artifactId || !encode || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              const response = await services.msgpack.encode({ artifact_id: artifactId }, signal);
              if (!signal.aborted) setConversion(response.data);
              return response;
            }, { key: 'encode', pending: '正在转换为 MessagePack…' });
          }}
        >
          {action.isPending('encode') ? '正在转换…' : 'JSON 转 MessagePack'}
        </Button>
        <Button
          variant="outline"
          disabled={!artifactId || !decode || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              const response = await services.msgpack.decode({ artifact_id: artifactId }, signal);
              if (!signal.aborted) setConversion(response.data);
              return response;
            }, { key: 'decode', pending: '正在转换为 JSON…' });
          }}
        >
          {action.isPending('decode') ? '正在转换…' : 'MessagePack 转 JSON'}
        </Button>
      </div>
      <ActionFeedback {...action} />
      {!encode && !decode && (
        <OperationNotice services={services} operation="plugin.msgpack.decode" label="格式转换" />
      )}
      {conversion && (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p>
            {conversion.result.filename} · {conversion.result.size} 字节
          </p>
          <Button
            variant="outline"
            disabled={download.pending}
            onClick={() => {
              const output = conversion;
              void download.run(async (signal) => {
                const response = await services.msgpack.download(output, signal);
                if (!signal.aborted) {
                  const url = URL.createObjectURL(response.data);
                  try {
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = output.result.filename;
                    link.click();
                  } finally {
                    URL.revokeObjectURL(url);
                  }
                }
                return response;
              }, { pending: '正在下载转换文件…' });
            }}
          >
            下载转换文件
          </Button>
          <ActionFeedback {...download} />
        </div>
      )}
      <h3 className="text-[15px] font-semibold">查询记录</h3>
      <div className="grid grid-cols-1 items-start gap-4 @md/analysis-tool:grid-cols-2">
        <Field label="跳过条数" type="number" min={0} value={offset} onChange={setOffset} />
        <Field label="每页条数" type="number" min={1} max={100} value={limit} onChange={setLimit} />
      </div>
      <details>
        <summary data-feedback="press" className="cursor-pointer py-1 text-sm font-medium">按字段筛选{field && ` · ${field}`}</summary>
        <div data-feedback="popup" className="mt-3 grid grid-cols-1 gap-4 @md/analysis-tool:grid-cols-2">
          <Field label="字段（留空显示全部）" value={field} onChange={setField} />
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label>匹配方式</Label>
            <Select
              value={operator}
              onValueChange={(next) => {
                if (next === 'equals' || next === 'contains' || next === 'greater' || next === 'less')
                  setOperator(next);
              }}
            >
              <SelectTrigger aria-label="比较方式">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="equals">等于</SelectItem>
                <SelectItem value="contains">包含文本</SelectItem>
                <SelectItem value="greater">大于数值</SelectItem>
                <SelectItem value="less">小于数值</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Field label="筛选值" value={value} onChange={setValue} />
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label>值的类型</Label>
            <Select
              value={valueType}
              onValueChange={(next) => {
                if (next === 'text' || next === 'number') setValueType(next);
              }}
            >
              <SelectTrigger disabled={operator !== 'equals'} aria-label="值的类型">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="text">文本</SelectItem>
                <SelectItem value="number">数值</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </details>
      <OperationNotice services={services} operation="plugin.msgpack.query" label="记录查询" />
      <Button
        disabled={!artifactId || !query || action.pending}
        onClick={() => read(Number(offset))}
      >
        {action.isPending('page') ? '正在读取…' : '读取这一页'}
      </Button>
      <div className="grid grid-cols-1 items-end gap-4 @md/analysis-tool:grid-cols-[1fr_7rem_auto]">
        <Field label="记录 ID" value={id} onChange={setId} />
        <Select value={idType} onValueChange={(type) => {
          if (type === 'number' || type === 'text') setIdType(type);
        }}>
          <SelectTrigger aria-label="记录 ID 类型"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="text">文本</SelectItem>
            <SelectItem value="number">数值</SelectItem>
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          disabled={!artifactId || !query || !id.trim() || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              const response = await services.msgpack.byId(
                { artifact_id: artifactId, id: idType === 'number' ? Number(id) : id },
                signal,
              );
              if (!signal.aborted) setPage(response.data);
              return response;
            }, { key: 'id', pending: '正在按 ID 查询…' });
          }}
        >
          {action.isPending('id') ? '正在查询…' : '按记录 ID 查询'}
        </Button>
      </div>
      {page && (
        <>
          <p>
            共 {page.total} 条 · 匹配 {page.matched} 条
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>位置</TableHead>
                <TableHead>数据</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.records.map((record, index) => (
                <TableRow key={page.offset + index}>
                  <TableCell>{page.offset + index}</TableCell>
                  <TableCell>
                    <RecordValue record={record} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Button
            variant="outline"
            disabled={action.pending || page.next_offset === null}
            onClick={() => {
              if (page.next_offset !== null) read(page.next_offset);
            }}
          >
            下一页
          </Button>
        </>
      )}
    </div>
  );
}

export function AnalysisPage({ services }: { services: AnalysisServices }) {
  const uploadId = useId();
  useEffect(() => {
    void services.operations.list(services.context.signal).catch(() => undefined);
  }, [services]);
  const [artifactId, setArtifactId] = useState('');
  const [filename, setFilename] = useState('');
  const [tool, setTool] = useState('dex');
  const upload = useAction();
  return (
    <div className="@container/analysis-page h-full min-h-0 min-w-0 w-full overflow-hidden">
    <section className="@container/analysis mx-auto h-full min-h-0 w-full min-w-0 max-w-[1648px] overflow-y-auto overscroll-contain px-studio-compact pb-7 text-[15px] text-studio-black @min-[960px]/analysis-page:px-studio-gutter" data-product-page="analysis">
      <h1 className="sr-only">DEX / MessagePack</h1>
      <div className="relative flex flex-wrap items-center justify-between border-b border-studio-tag">
        <Tabs className="min-w-0 flex-[1_1_19rem]" value={tool} onValueChange={setTool}>
          <TabsList className="mb-0 justify-start border-0">
            <TabsTrigger className={`${tabClass} min-w-[74px]`} value="dex">DEX 分析</TabsTrigger>
            <TabsTrigger className={tabClass} value="msgpack">MessagePack 工具</TabsTrigger>
          </TabsList>
        </Tabs>
        <details key={tool} className="group ml-auto text-[14px] text-muted-foreground">
          <summary className="flex cursor-pointer list-none items-center gap-3 py-3 @min-[440px]/analysis:pr-8">
            {tool === 'dex' ? '分析范围' : '文件格式'}
            <span aria-hidden="true" className="size-1.5 rotate-45 border-r border-b motion-safe:transition-transform group-open:rotate-225" />
          </summary>
          <p data-feedback="popup" className="absolute top-full right-0 z-10 w-80 max-w-full rounded-lg border border-studio-tag bg-background p-4 leading-6 shadow-md">
            {tool === 'dex'
              ? '只根据文件内容检查 SDK 线索，命中不代表运行时一定加载。'
              : '支持 JSON 与 MessagePack 互转，也可以按页或按记录 ID 查询。'}
          </p>
        </details>
      </div>
      <div className="mt-7 grid min-w-0 items-start gap-x-10 gap-y-6 @min-[800px]/analysis:grid-cols-[17.5rem_minmax(0,1fr)] @min-[820px]/analysis:grid-cols-[300px_minmax(0,1fr)] @min-[1024px]/analysis:grid-cols-[364px_minmax(0,1fr)]">
      <aside className="min-w-0 border-b border-studio-tag pb-6 @min-[800px]/analysis:mt-2 @min-[800px]/analysis:min-h-[486px] @min-[800px]/analysis:border-r @min-[800px]/analysis:border-b-0 @min-[800px]/analysis:pr-[31px]" aria-label="分析文件来源">
        <h2 className="text-[22px] leading-[30px] font-bold">{tool === 'dex' ? 'DEX 文件' : '数据文件'}</h2>

        <Input
          id={uploadId}
          className="peer sr-only"
          type="file"
          accept={tool === 'dex' ? '.dex' : '.json,.msgpack'}
          disabled={upload.pending}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file)
              void upload.run(async (signal) => {
                const response = await services.artifacts.upload(file.name, file, signal);
                if (!signal.aborted) {
                  setArtifactId(response.data.id);
                  setFilename(response.data.filename);
                }
                return response;
              }, { pending: '正在上传文件…' });
          }}
        />
        <Label data-feedback="press" htmlFor={uploadId} className="mt-4 flex h-[42px] cursor-pointer items-center justify-center rounded-lg bg-studio-action-soft text-[14px] font-bold hover:bg-studio-selected peer-disabled:cursor-wait peer-disabled:opacity-50 peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
          {tool === 'dex' ? '上传 .dex 文件' : '上传 .json 或 .msgpack 文件'}
        </Label>
        {filename && <p className="mt-[19px] font-mono text-[17px] leading-6 font-bold wrap-anywhere" role="status">已选择 {filename}</p>}
        <div className="mt-6">
          <Field label="文件 ID" placeholder="粘贴已有文件的 ID" value={artifactId} onChange={(next) => {
            upload.reset();
            setFilename('');
            setArtifactId(next);
          }} />
        </div>
        <ActionFeedback {...upload} />
      </aside>
      <div className="@container/analysis-tool min-w-0">
      {tool === 'dex' && <DexSection services={services} artifactId={artifactId} />}
      {tool === 'msgpack' && <MsgpackSection services={services} artifactId={artifactId} />}
      </div>
      </div>
    </section>
    </div>
  );
}

export function mountAnalysis(target: HTMLElement, context: HostContext) {
  const services = createAnalysisServices(context);
  try {
    const release = hostUi().mountReact(target, <AnalysisPage services={services} />);
    return async () => { try { await release(); } finally { services.dispose(); } };
  } catch (error) { services.dispose(); throw error; }
}
