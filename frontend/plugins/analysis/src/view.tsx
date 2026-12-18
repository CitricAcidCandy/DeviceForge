import { hostUi } from '@deviceforge/plugin-sdk';
import { useEffect, useId, useState } from 'react';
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
    ['文件字节', result.file_size],
    ['定义类', result.counts.defined_classes],
    ['字符串', result.counts.strings],
    ['类型', result.counts.types],
    ['方法', result.counts.methods],
  ] as const;
  return (
    <div className="mt-[33px]">
      <dl className="grid grid-cols-2 gap-y-[26px] @min-[440px]/analysis-tool:grid-cols-3">
        {metrics.map(([label, value]) => (
          <div key={label} className="min-w-0 pr-2">
            <dt className="text-[14px] leading-6 text-muted-foreground">{label}</dt>
            <dd className="font-mono text-[26px] leading-[44px] font-bold wrap-anywhere @min-[640px]/analysis-tool:text-[32px]">{value}</dd>
          </div>
        ))}
      </dl>
      <dl className="mt-3 flex flex-wrap gap-x-8 text-[14px] leading-[22px] text-muted-foreground">
        <div className="flex gap-2.5"><dt>原型</dt><dd>{result.counts.prototypes}</dd></div>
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
    action.cancel();
    setResult(null);
  }, [artifactId, action.cancel]);
  return (
    <div className="min-w-0">
      <OperationNotice services={services} operation="plugin.dex-analysis.inspect" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[28px] leading-[42px] font-bold">DEX 统计</h2>
        <Button
          className={`${primaryAction} w-40`}
          disabled={!artifactId || !inspectAvailable || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              await services.dex.refreshOperations(signal);
              const response = await services.dex.inspect({ artifact_id: artifactId }, signal);
              if (!signal.aborted) setResult(response.data);
              return response;
            });
          }}
        >
          读取 DEX 统计
        </Button>
      </div>
      {result && <DexStatistics result={result} />}
      <h3 className="mt-4 border-t border-studio-tag pt-[17px] text-[19px] leading-[30px] font-bold">SDK 规则</h3>
      <OperationNotice services={services} operation="plugin.dex-analysis.scan_sdks" />
      <div className="mt-2.5 grid grid-cols-1 items-start gap-4 @md/analysis-tool:grid-cols-2 @min-[30rem]/analysis-tool:grid-cols-[34%_minmax(0,1fr)]">
        <Field label="DEX 规则名称" value={name} onChange={setName} />
        <Field
          label="DEX 包路径"
          value={packagePath}
          onChange={setPackagePath}
          placeholder="com.example.sdk"
        />
      </div>
      <div className="mt-4 grid grid-cols-1 items-end gap-4 @md/analysis-tool:mt-[29px] @md/analysis-tool:grid-cols-[minmax(0,1fr)_162px]">
        <Field label="DEX 类名（可选）" value={className} onChange={setClassName} />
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
            });
          }}
        >
          检查此 SDK 规则
        </Button>
      </div>
      <ActionFeedback {...action} />
      {result && (
        <div className="mt-5 min-w-0 space-y-4 wrap-anywhere">
          {'findings' in result &&
            result.findings.map((finding) => (
              <div className="space-y-2 rounded-lg border border-border p-3" key={finding.rule.name}>
                <h3 className="text-[15px] font-semibold">{finding.rule.name}</h3>
                <p>
                  包证据：{finding.package_found ? '命中' : '未命中'} · 类证据：
                  {finding.class_found === null
                    ? '未限定'
                    : finding.class_found
                      ? '命中'
                      : '未命中'}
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
  const [operator, setOperator] = useState<'equals' | 'contains' | 'greater' | 'less'>('equals');
  const [valueType, setValueType] = useState<'text' | 'number'>('text');
  const encode = useOperationAvailable(services, 'plugin.msgpack.encode');
  const decode = useOperationAvailable(services, 'plugin.msgpack.decode');
  const query = useOperationAvailable(services, 'plugin.msgpack.query');
  useEffect(() => {
    action.cancel();
    download.cancel();
    setConversion(null);
    setPage(null);
  }, [artifactId, action.cancel, download.cancel]);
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
    });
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
            });
          }}
        >
          JSON 转 MessagePack
        </Button>
        <Button
          variant="outline"
          disabled={!artifactId || !decode || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              const response = await services.msgpack.decode({ artifact_id: artifactId }, signal);
              if (!signal.aborted) setConversion(response.data);
              return response;
            });
          }}
        >
          MessagePack 转 JSON
        </Button>
      </div>
      {!encode && !decode && (
        <OperationNotice services={services} operation="plugin.msgpack.decode" />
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
              });
            }}
          >
            下载转换文件
          </Button>
          <ActionFeedback {...download} />
        </div>
      )}
      <h3 className="text-[15px] font-semibold">分页与筛选</h3>
      <div className="grid grid-cols-1 items-start gap-4 @md/analysis-tool:grid-cols-2">
        <Field label="记录偏移" type="number" min={0} value={offset} onChange={setOffset} />
        <Field label="记录页长" type="number" min={1} max={100} value={limit} onChange={setLimit} />
        <Field label="筛选字段（留空不筛选）" value={field} onChange={setField} />
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label>比较方式</Label>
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
          <Label>相等值类型</Label>
          <Select
            value={valueType}
            onValueChange={(next) => {
              if (next === 'text' || next === 'number') setValueType(next);
            }}
          >
            <SelectTrigger aria-label="相等值类型">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="text">文本</SelectItem>
              <SelectItem value="number">数值</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <OperationNotice services={services} operation="plugin.msgpack.query" />
      <Button
        disabled={!artifactId || !query || action.pending}
        onClick={() => read(Number(offset))}
      >
        读取此页
      </Button>
      <div className="grid grid-cols-1 items-start gap-4 @md/analysis-tool:grid-cols-2">
        <Field label="记录 ID" value={id} onChange={setId} />
        <Button
          variant="outline"
          disabled={!artifactId || !query || action.pending}
          onClick={() => {
            void action.run(async (signal) => {
              const response = await services.msgpack.byId(
                { artifact_id: artifactId, id: valueType === 'number' ? Number(id) : id },
                signal,
              );
              if (!signal.aborted) setPage(response.data);
              return response;
            });
          }}
        >
          按 ID 查询
        </Button>
      </div>
      <ActionFeedback {...action} />
      {page && (
        <>
          <p>
            总记录 {page.total} · 匹配 {page.matched}；按 ID 可能存在重复匹配。
          </p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>记录位置</TableHead>
                <TableHead>服务器返回的记录</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.records.map((record, index) => (
                <TableRow key={page.offset + index}>
                  <TableCell>{page.offset + index}</TableCell>
                  <TableCell>
                    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 font-mono text-xs">{JSON.stringify(record, null, 2)}</pre>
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
        <Tabs value={tool} onValueChange={setTool}>
          <TabsList className="mb-0 border-0">
            <TabsTrigger className={`${tabClass} min-w-[74px]`} value="dex">DEX 分析</TabsTrigger>
            <TabsTrigger className={tabClass} value="msgpack">MessagePack 工具</TabsTrigger>
          </TabsList>
        </Tabs>
        <details key={tool} className="group ml-auto text-[14px] text-muted-foreground">
          <summary className="flex cursor-pointer list-none items-center gap-3 py-3 @min-[440px]/analysis:pr-8">
            {tool === 'dex' ? '分析范围' : '格式与精度'}
            <span aria-hidden="true" className="size-1.5 rotate-45 border-r border-b group-open:rotate-225" />
          </summary>
          <p className="absolute top-full right-0 z-10 w-80 max-w-full rounded-lg border border-studio-tag bg-background p-4 leading-6 shadow-md">
            {tool === 'dex'
              ? '分析仅检查文件内容。SDK 规则命中表示文件中存在匹配的类，实际运行情况需另行确认。'
              : '支持标准 MessagePack 格式和分页查询。超出安全精度的整数会导致查询失败，旧版私有 DLL 格式可能无法读取。'}
          </p>
        </details>
      </div>
      <div className="mt-7 grid min-w-0 items-start gap-x-10 gap-y-6 @min-[800px]/analysis:grid-cols-[17.5rem_minmax(0,1fr)] @min-[820px]/analysis:grid-cols-[300px_minmax(0,1fr)] @min-[1024px]/analysis:grid-cols-[364px_minmax(0,1fr)]">
      <aside className="min-w-0 border-b border-studio-tag pb-6 @min-[800px]/analysis:mt-2 @min-[800px]/analysis:min-h-[486px] @min-[800px]/analysis:border-r @min-[800px]/analysis:border-b-0 @min-[800px]/analysis:pr-[31px]" aria-label="分析文件来源">
        <h2 className="text-[22px] leading-[30px] font-bold">{tool === 'dex' ? 'Android DEX 文件' : 'JSON 或 MessagePack 文件'}</h2>
        <p className="mt-2 mb-5 text-sm leading-6 text-muted-foreground">
          {tool === 'dex'
            ? '查看类和方法数量，按包路径或类名检查 SDK。'
            : '在 JSON 和 MessagePack 之间转换，或按字段和 ID 查询 MessagePack 记录。'}
        </p>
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
              });
          }}
        />
        <Label htmlFor={uploadId} className="flex h-[42px] cursor-pointer items-center justify-center rounded-lg bg-studio-action-soft text-[14px] font-bold hover:bg-studio-selected peer-disabled:cursor-wait peer-disabled:opacity-50 peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
          {tool === 'dex' ? '上传 .dex 文件' : '上传 .json 或 .msgpack 文件'}
        </Label>
        {filename && <p className="mt-[19px] font-mono text-[17px] leading-6 font-bold wrap-anywhere">{filename}</p>}
        <div className="mt-6">
          <Field label="产物 ID" placeholder="或粘贴服务器文件的产物 ID" value={artifactId} onChange={(next) => {
            upload.cancel();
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
