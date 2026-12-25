import { WorkbenchSearch } from '@deviceforge/business-kit/react';
import { applicationName, nameRow } from '../application-name.ts';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, MoreHorizontal, PackagePlus, RefreshCw } from 'lucide-react';
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, EmptyState, Field, JsonResult } from './ui.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from './dropdown-menu.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@deviceforge/business-kit/dialog';
import { prepareApksInstallInput } from '../model/package-analysis/index.ts';
import type { DeviceRef } from '@deviceforge/plugin-sdk';
import { ActionFeedback, useAction, useSnapshot } from '@deviceforge/business-kit/react';
import type { DeviceAppsServices } from '../services.ts';
import type { AppReport } from '../drafts.ts';
import { useDraft } from './draft-state.ts';
import { appIdentifierInput, capabilityGate, decodeAppList, decodeDeviceBusinessResult, deviceAction, deviceKey, executeDeviceTask, sameDevice } from '@deviceforge/business-kit/device';
import type { AppCapability } from '@deviceforge/business-kit/device';
import { ApiError } from '@deviceforge/business-kit/api';
import { useEntryActions } from '@deviceforge/devices/model';

function AppEntryActions({ services, reference, identifier }: {
  services: DeviceAppsServices; reference: DeviceRef; identifier: string;
}) {
  const { providerId, generation, localId } = reference;
  const target = useMemo(() => ({ reference: { providerId, generation, localId }, identifier }),
    [providerId, generation, localId, identifier]);
  // 已在行菜单内，直接展示操作，避免嵌套弹层。
  const anchor = useEntryActions(services.context, services.entryActions, target, 'toolbar');
  return anchor && <div ref={anchor} className="min-w-0 empty:hidden" />;
}

type RowAction = 'app.start' | 'app.stop' | 'app.uninstall' | 'app.detail' | 'app.reset';
/** 行菜单的顺序：能做的在上面，破坏性的沉底并用分隔线隔开。 */
const rowActions: readonly { id: RowAction; label: string; destructive?: boolean }[] = [
  { id: 'app.start', label: '启动应用' },
  { id: 'app.stop', label: '停止应用' },
  { id: 'app.reset', label: '清除数据', destructive: true },
  { id: 'app.uninstall', label: '卸载应用', destructive: true },
];
const actionNames: Readonly<Record<RowAction, string>> = {
  'app.start': '启动',
  'app.stop': '停止',
  'app.uninstall': '卸载',
  'app.detail': '详情',
  'app.reset': '清除数据',
};
/* 一次多渲染 60 行；比 30 条一页的翻页少一次点击，也不用重排滚动位置。 */
const PAGE_STEP = 60;
const FIRST_PAGE = 60;

function detailSummary(report: AppReport | null) {
  if (report?.capability !== 'app.detail') return null;
  const result = report.data.result;
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const label = result['label'];
  const icon = result['icon'];
  const version = result['versionName'];
  const code = result['versionCode'];
  const versionName = typeof version === 'string' ? version.trim() : '';
  const versionCode = typeof code === 'number' || typeof code === 'string' ? String(code).trim() : '';
  return {
    label: typeof label === 'string' ? label.trim() : '',
    icon: typeof icon === 'string' && /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(icon) ? icon : '',
    version: [versionName, versionCode].filter(Boolean).join(' · '),
  };
}

export function AppsPage({
  services,
  compact = false,
  active = true,
  analysisTrigger,
  nameRequest,
}: {
  nameRequest?: AbortSignal | undefined;
  services: DeviceAppsServices;
  /** 收进设备工作台右栏：不重复设备身份，也不把读取按钮做成主按钮。 */
  compact?: boolean;
  active?: boolean;
  analysisTrigger?: ReactNode;
}) {
  const snapshot = useSnapshot(services.devices);
  const catalog = useSnapshot(services.operations);
  const reference = snapshot.selection;
  const key = deviceKey(reference);
  const operations = catalog.pending ? [] : (catalog.result?.data ?? []);
  const [list, setList] = useDraft(services.drafts.apps.list);
  const [report, setReport] = useDraft(services.drafts.apps.report);
  const [filter, setFilter] = useDraft(services.drafts.apps.filter);
  const [visible, setVisible] = useDraft(services.drafts.apps.visible);
  const [ability, setAbility] = useDraft(services.drafts.apps.ability);
  const [artifactId, setArtifactId] = useDraft(services.drafts.apps.artifactId);
  const [filename, setFilename] = useDraft(services.drafts.apps.filename);
  const [format, setFormat] = useDraft(services.drafts.apps.format);
  const [modules, setModules] = useDraft(services.drafts.apps.modules);
  const [installOpen, setInstallOpen] = useDraft(services.drafts.apps.installOpen);
  const [confirmation, setConfirmation] = useDraft(services.drafts.apps.confirmation);
  const [rowMenu, setRowMenu] = useState<{ key: string; identifier: string } | null>(null);
  const reading = useAction();
  const action = useAction();
  const upload = useAction();
  const uploadId = useId();
  const installPanelId = useId();
  const busy = reading.pending || action.pending || upload.pending;
  const gate = (id: AppCapability) => capabilityGate(snapshot, operations, id);
  const listing = gate('packages');
  const start = gate('app.start');
  const detail = gate('app.detail');
  const installId = format === 'apks' ? 'app.install_apks' : 'app.install';
  const install = gate(installId);
  const currentList = list?.key === key ? list.data : null;
  const currentReport = report?.key === key ? report : null;
  const summary = detailSummary(currentReport);
  const names = useMemo(() => new Map(currentList?.applications?.map((app) => [app.identifier, app.label])), [currentList]);
  const icons = useMemo(() => new Map(currentList?.applications?.flatMap((app) => app.icon ? [[app.identifier, app.icon] as const] : [])), [currentList]);
  const query = filter.trim().toLowerCase();
  const filtered = currentList?.identifiers.filter((identifier) =>
    identifier.toLowerCase().includes(query) ||
    names.get(identifier)?.toLowerCase().includes(query) ||
    (identifier === currentReport?.identifier && summary?.label.toLowerCase().includes(query)),
  ) ?? [];
  const rows = filtered.slice(0, visible);
  const nameIndex = useMemo(() => nameRow(services), [services, key, currentList, currentReport]);
  const anchor = currentList?.identifiers[nameIndex];
  const navigation = services.context.navigation;
  const bindName = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const release = navigation?.bindControl?.(node, applicationName);
    return () => { void release?.(); };
  }, [navigation]);
  useEffect(() => { navigation?.invalidateControls?.(); }, [navigation, anchor, key]);
  useEffect(() => {
    if (!nameRequest || nameRequest.aborted || !anchor || !active) return;
    const filteredIndex = filtered.indexOf(anchor);
    if (filteredIndex < 0) setFilter('');
    const index = filteredIndex < 0 ? nameIndex : filteredIndex;
    if (index >= visible) setVisible(index + 1);
  }, [nameRequest]);
  const rest = filtered.length - rows.length;
  const openRow = active && rowMenu?.key === key && rows.includes(rowMenu.identifier) ? rowMenu.identifier : null;
  useEffect(() => { if (rowMenu && !openRow) setRowMenu(null); }, [rowMenu, openRow]);
  const previousKey = useRef(key);
  useEffect(() => {
    if (previousKey.current === key) return;
    previousKey.current = key;
    reading.cancel();
    action.cancel();
    upload.cancel();
    setList(null);
    setReport(null);
    setConfirmation(null);
    setVisible(FIRST_PAGE);
    setAbility('');
    setInstallOpen(true);
  }, [key, reading.cancel, action.cancel, upload.cancel]);
  const activeReference = (target: DeviceRef) =>
    sameDevice(services.devices.snapshot().selection, target);
  const refresh = () => {
    const target = reference;
    if (!target || (catalog.result && !listing.capability)) return;
    void reading.run(async (signal) => {
      const currentCatalog = await services.ensureOperations(signal);
      const selectedGate = capabilityGate(services.devices.snapshot(), currentCatalog.data,
        'packages', null, target);
      if (!selectedGate.capability)
        throw new ApiError('protocol', 'device_action_unavailable',
          selectedGate.reason || '当前设备不支持应用列表');
      const rich = !!selectedGate.fields && 'launcher' in selectedGate.fields;
      const response = await executeDeviceTask(
        services,
        'packages',
        deviceAction(target, selectedGate, rich ? { launcher: true } : {}),
        signal,
        decodeAppList,
      );
      if (!signal.aborted && activeReference(target)) {
        setList({ key: deviceKey(target), data: response.data });
        setVisible(FIRST_PAGE);
        /* 列表读出来就把安装区收起来：这时候用户要看的是应用，不是上传表单。 */
        setInstallOpen(false);
      }
      return response;
    });
  };
  const runRow = (id: RowAction, identifier: string, target: DeviceRef) => {
    if (!activeReference(target)) return;
    const currentGate = capabilityGate(
      services.devices.snapshot(),
      operations,
      id,
      null,
      target,
    );
    if (!currentGate.capability) return;
    void action.run(async (signal) => {
      const response = await executeDeviceTask(
        services,
        id,
        deviceAction(
          target,
          currentGate,
          appIdentifierInput(currentGate, identifier, id === 'app.start' ? ability : ''),
        ),
        signal,
        decodeDeviceBusinessResult,
      );
      if (!signal.aborted && activeReference(target)) {
        setReport({ key: deviceKey(target), identifier, capability: id, data: response.data });
        if (id === 'app.uninstall') setList(null);
      }
      return response;
    });
  };
  const accept = (file: File) => {
    const suffix = file.name.split('.').at(-1)?.toLowerCase();
    if (suffix !== 'apk' && suffix !== 'apks' && suffix !== 'hap') return;
    const target = reference;
    void upload.run(async (signal) => {
      const response = await services.artifacts.upload(file.name, file, signal);
      if (!signal.aborted && sameDevice(services.devices.snapshot().selection, target)) {
        setArtifactId(response.data.id);
        setFilename(response.data.filename);
        setFormat(suffix);
      }
      return response;
    });
  };
  const runInstall = () => {
    const target = reference;
    const selectedGate = install;
    const selectedFormat = format;
    if (!target || !selectedGate.capability) return;
    void action.run(async (signal) => {
      const input =
        selectedFormat === 'apks'
          ? prepareApksInstallInput({
              artifact_id: artifactId,
              ...(modules.trim() ? { modules: modules.split(',').map((item) => item.trim()) } : {}),
            })
          : { artifact_id: artifactId };
      const response = await executeDeviceTask(
        services,
        installId,
        deviceAction(target, selectedGate, input),
        signal,
        decodeDeviceBusinessResult,
      );
      if (!signal.aborted && activeReference(target)) {
        setReport({
          key: deviceKey(target),
          identifier: filename || artifactId,
          capability: installId,
          data: response.data,
        });
        setList(null);
      }
      return response;
    });
  };
  const confirmationGate = confirmation
    ? capabilityGate(snapshot, operations, confirmation.capability, null, confirmation.reference)
    : null;
  const tools = (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <WorkbenchSearch className="flex-1" clearLabel="清除筛选"
          onClear={() => { setFilter(''); setVisible(FIRST_PAGE); }}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setVisible(FIRST_PAGE);
          }}
          placeholder={names.size || summary?.label ? '搜索应用名或包名' : '搜索包名'}
          aria-label="筛选应用标识"
          spellCheck={false} />
        <Button type="button" className="h-9 shrink-0 gap-1.5" aria-busy={reading.pending}
          disabled={!reference || (catalog.result !== null && !listing.capability) || busy}
          title={catalog.result && listing.reason ? listing.reason : currentList ? '重新读取应用列表' : '读取应用列表'}
          aria-label={currentList ? '重新读取应用列表' : '读取应用列表'}
          onClick={refresh}
        >
          <RefreshCw aria-hidden="true" className={reading.pending ? 'motion-safe:animate-spin' : ''} />
          {currentList ? '刷新' : '读取'}
        </Button>
      </div>
      {catalog.result && listing.reason && <p className="text-xs text-muted-foreground">{listing.reason}</p>}
      <ActionFeedback {...reading} />
      <div className="flex min-w-0 items-center justify-between gap-2">
        <Button size="sm" variant="ghost" type="button" data-feedback="press" aria-expanded={installOpen} aria-controls={installPanelId}
          className="inline-flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-studio-black hover:bg-studio-action-soft aria-expanded:bg-studio-selected"
          onClick={() => setInstallOpen(!installOpen)}>
          <PackagePlus aria-hidden="true" className="size-4 shrink-0" />
          <span className="shrink-0">安装应用</span>
          {filename && <span className="truncate font-mono text-xs" title={filename}>{filename}</span>}
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 motion-safe:transition-transform ${installOpen ? 'rotate-180' : ''}`} />
        </Button>
        {analysisTrigger}
      </div>
    </>
  );
  const applications = (
    <>
      {'ability' in (start.fields ?? {}) && (
        <details className="border-t border-border">
          <summary className="cursor-pointer text-xs leading-8 text-studio-legend">启动 Ability（可选）</summary>
          <Field
            label="Ability"
            value={ability}
            onChange={setAbility}
            hint="留空由提供者按实际应用详情推导。"
            placeholder="留空自动推导"
          />
        </details>
      )}
      {currentList ? (
        currentList.unrecognized.length > 0 ? (
          <EmptyState
            title="应用列表文本未识别"
            description="返回文本包含未知行，尚未生成可操作应用清单。请展开原始输出供排查。"
          />
        ) : rows.length ? (
          <>
            <div role="status" className="text-xs tabular-nums text-studio-legend">
              {query ? `${filtered.length} / ${currentList.identifiers.length}` : filtered.length} 个应用
            </div>
            <ul className="divide-y divide-border border-y border-border" aria-label="设备应用标识">
              {rows.map((identifier) => {
                const selected = currentReport?.capability === 'app.detail' && currentReport.identifier === identifier;
                const metadata = selected ? summary : null;
                const label = metadata?.label || names.get(identifier);
                const icon = metadata?.icon || icons.get(identifier);
                const split = identifier.lastIndexOf('.') + 1;
                return <li key={identifier} data-selected={selected}
                  className="flex min-w-0 flex-wrap items-center gap-x-1 py-1.5 pl-1 transition-colors duration-150 hover:bg-studio-action-soft data-[selected=true]:bg-studio-selected @min-[480px]/apps:gap-x-3">
                  {icon && <img className="mr-1 size-8 shrink-0 rounded-lg object-contain" alt="" src={icon} />}
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere] @min-[480px]/apps:flex @min-[480px]/apps:items-baseline @min-[480px]/apps:gap-3">
                    {label && label !== identifier && <strong className="text-sm font-semibold text-studio-black"
                      ref={active && identifier === anchor ? bindName : undefined}>{label}</strong>}
                    <div className="font-mono text-xs leading-5 text-studio-legend" title={identifier}>
                      {identifier.slice(0, split)}<span className="text-[13px] font-semibold text-studio-black">{identifier.slice(split)}</span>
                    </div>
                    {metadata?.version && <span className="text-xs tabular-nums text-studio-legend">版本 {metadata.version}</span>}
                  </div>
                  {detail.capability && (
                    <button type="button" disabled={busy} aria-label={`${selected ? '更新' : '查看'} ${identifier} 的详情`}
                      className="h-8 shrink-0 rounded-md px-2 text-[13px] font-medium text-studio-black hover:bg-background disabled:opacity-50"
                      onClick={() => { if (reference) runRow('app.detail', identifier, reference); }}>
                      {selected ? '更新详情' : '详情'}
                    </button>
                  )}
                  <DropdownMenu open={openRow === identifier}
                    onOpenChange={(open) => setRowMenu(open ? { key, identifier } : null)}>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="grid size-8 shrink-0 place-items-center rounded-md text-studio-legend hover:bg-background data-[state=open]:bg-studio-selected data-[state=open]:text-studio-black [&>svg]:size-4"
                        aria-label={`${identifier} 的操作`}
                        disabled={busy}
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-[172px] [&_[data-slot=dropdown-menu-item]]:text-[13px]">
                      <DropdownMenuLabel className="max-w-[260px] px-2 py-1 font-mono text-xs text-studio-legend [overflow-wrap:anywhere]">
                        {identifier}
                      </DropdownMenuLabel>
                      {openRow === identifier && reference && (
                        <AppEntryActions services={services} reference={reference} identifier={identifier} />
                      )}
                      <DropdownMenuSeparator />
                      {rowActions.map((item) => {
                        const supported = gate(item.id);
                        if (item.id === 'app.reset' && !supported.capability) return null;
                        return (
                          <DropdownMenuItem
                            key={item.id}
                            className="min-h-8 focus:bg-studio-selected focus:text-studio-black"
                            variant={item.destructive ? 'destructive' : 'default'}
                            disabled={!supported.capability || busy}
                            title={supported.reason ?? undefined}
                            onSelect={() => {
                              const target = reference;
                              if (!target) return;
                              if (item.id === 'app.uninstall' || item.id === 'app.reset') {
                                setConfirmation({
                                  reference: target,
                                  identifier,
                                  capability: item.id,
                                });
                              } else {
                                runRow(item.id, identifier, target);
                              }
                            }}
                          >
                            {item.label}
                          </DropdownMenuItem>
                        );
                      })}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  {selected && (
                    <details className="min-w-0 basis-full px-2 text-xs text-studio-black [&_pre]:max-h-44 [&_pre]:overflow-auto"
                      open={!metadata?.label && !metadata?.version && !metadata?.icon}>
                      <summary className="cursor-pointer leading-8">详情原始结果</summary>
                      <JsonResult value={currentReport.data.result} />
                    </details>
                  )}
                </li>;
              })}
            </ul>
              {rest > 0 && (
                <button
                  type="button"
                  className="min-h-8 rounded-md text-[13px] font-medium text-studio-black hover:bg-studio-action-soft"
                  onClick={() => setVisible(visible + PAGE_STEP)}
                >
                  再显示 {Math.min(PAGE_STEP, rest)} 个
                </button>
              )}
          </>
        ) : (
          <p role="status" className="py-3 text-center text-[13px] text-studio-legend [overflow-wrap:anywhere]">
            {currentList.identifiers.length
              ? `没有匹配「${filter}」的应用。`
              : '设备返回了空应用列表。'}
          </p>
        )
      ) : (
        !reading.pending && <p role="status" className="py-3 text-center text-[13px] text-studio-legend">尚未读取应用列表</p>
      )}
      {currentList && (
        <details>
          <summary className="cursor-pointer text-xs leading-8 text-studio-legend">原始输出</summary>
          <pre className="max-h-[180px] overflow-auto rounded-md bg-[var(--surface-sunken)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{currentList.output || '（空文本）'}</pre>
        </details>
      )}

    </>
  );
  return (
    <div className="@container/apps flex min-w-0 flex-col gap-2 pt-2 [&_label]:text-xs [&_label]:text-studio-legend [&_summary]:min-h-8"
      data-compact={compact ? 'true' : undefined} data-product-section="apps">
      {tools}
      <div id={installPanelId} hidden={!installOpen}
        className="grid min-w-0 gap-2 border-y border-border py-3 [&[hidden]]:hidden @min-[560px]/apps:grid-cols-2 @min-[560px]/apps:gap-x-4 [&_.form-item]:m-0 [&_.form-item]:grid-cols-1 [&_.form-item]:gap-1 [&_.form-item>label]:pt-0 [&_input]:h-8 [&_input]:min-w-0 [&_[data-slot=select-trigger]]:h-8">
        <div className="grid min-w-0 gap-1">
          <Label htmlFor={uploadId}>上传 APK / APKS / HAP</Label>
          <Input
            id={uploadId}
            type="file"
            accept=".apk,.apks,.hap"
            disabled={busy || !reference}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) accept(file);
            }}
          />
          <ActionFeedback {...upload} />
        </div>
        <fieldset disabled={busy} className="grid min-w-0 grid-cols-[minmax(0,1fr)_92px] items-start gap-2">
          <Field
            label="产物 ID"
            value={artifactId}
            onChange={setArtifactId}
            placeholder="上传后自动填入"
          />
          <div className="grid min-w-0 gap-1">
            <Label>格式</Label>
            <Select
              value={format}
              onValueChange={(value) => {
                if (value === 'apk' || value === 'apks' || value === 'hap') setFormat(value);
              }}
            >
              <SelectTrigger aria-label="安装包格式">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="apk">APK</SelectItem>
                <SelectItem value="apks">APKS</SelectItem>
                <SelectItem value="hap">HAP</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </fieldset>
        {format === 'apks' && (
          <Field
            label="安装 APKS 模块（可选）"
            value={modules}
            onChange={setModules}
            hint="逗号分隔；模块须唯一，ALL 只能单选。"
          />
        )}
        <p className="col-span-full text-xs leading-5 text-studio-legend">
          {install.reason ?? '取消等待不会撤销已执行的安装。'}
        </p>
        <Button
          className="col-span-full h-8 w-full bg-studio-black text-studio-white @min-[560px]/apps:w-auto @min-[560px]/apps:justify-self-end"
          disabled={!artifactId.trim() || !install.capability || busy}
          onClick={runInstall}
        >
          安装到当前设备
        </Button>
      </div>

      <ActionFeedback {...action} />
      {currentReport && currentReport.capability !== 'app.detail' && (
        <div className="flex flex-col gap-1.5 border-t border-[var(--hairline)] pt-2.5 [&>h3]:m-0 [&>h3]:text-[13px] [&>h3]:font-semibold [&>h3]:text-[var(--text-strong)] [&_pre]:max-h-[180px]">
          <h3>
            {currentReport.capability === 'app.install' ||
            currentReport.capability === 'app.install_apks'
              ? '安装任务完成'
              : `${actionNames[currentReport.capability]}任务完成`}
          </h3>
          <p className="m-0 text-xs [overflow-wrap:anywhere] text-[var(--text-faint)] font-mono">{currentReport.identifier}</p>
          <JsonResult value={currentReport.data.result} />
        </div>
      )}
      {applications}
      <Dialog
        open={active && confirmation !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirmation?.capability === 'app.reset' ? '清除应用数据？' : '卸载设备应用？'}
            </DialogTitle>
            <DialogDescription>
              {confirmation?.identifier} · 设备 {confirmation?.reference.localId} · 提供者{' '}
              {confirmation?.reference.providerId} / {confirmation?.reference.generation}。
              {confirmation?.capability === 'app.reset'
                ? '应用的数据将被清除。'
                : '应用及其设备数据可能被移除。'}
              取消等待不能证明操作未发生。
            </DialogDescription>
          </DialogHeader>
          {confirmationGate?.reason && (
            <p className="text-xs leading-relaxed text-[var(--text-faint)]">{confirmationGate.reason}</p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmation(null)}>
              保留应用
            </Button>
            <Button
              variant="destructive"
              disabled={busy || !confirmationGate?.capability}
              onClick={() => {
                const target = confirmation;
                if (target) {
                  setConfirmation(null);
                  runRow(target.capability, target.identifier, target.reference);
                }
              }}
            >
              {confirmation?.capability === 'app.reset' ? '确认清除数据' : '确认卸载'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
