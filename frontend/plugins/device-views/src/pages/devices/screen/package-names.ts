import { useEffect, useState } from 'react';
import { isRecord } from '@deviceforge/business-kit/api';
import { createJobRunner } from '@deviceforge/business-kit/jobs';
import { createPublicGateway } from '@deviceforge/business-kit/platform';
import { useSnapshot } from '../../../ui.tsx';
import type { LauncherServices } from '../../../services.ts';

import { packageNameOperation as operation } from '../../../application-name.ts';
type Alias = { project: string; channel: string | null };
export type PackageNames = ReadonlyMap<string, Alias>;
const empty: PackageNames = new Map();

function decode(value: unknown, identifiers: readonly string[]): PackageNames {
  // 任务执行器已取出 job.result，独立操作直接返回 matches。
  if (!isRecord(value) || !Array.isArray(value.matches)) return empty;
  const allowed = new Set(identifiers);
  const names = new Map<string, Alias>();
  for (const match of value.matches) {
    if (!isRecord(match)) continue;
    const { identifier, project, channel } = match;
    if (typeof identifier === 'string' && allowed.has(identifier) && typeof project === 'string' && project.trim()
      && (channel === null || typeof channel === 'string')) names.set(identifier, { project, channel });
  }
  return names;
}

// 包名列表的引用只在重新读取或增删应用时改变，图标分批更新不会重复请求别名。
export function usePackageNames(services: LauncherServices, ids: readonly string[] | undefined) {
  const catalog = useSnapshot(services.operations);
  const enabled = catalog.result?.data.some(item => item.id === operation);
  const [resolved, setResolved] = useState<{ ids: readonly string[]; names: PackageNames }>();
  const { context } = services;
  useEffect(() => {
    setResolved(undefined);
    if (!enabled || !ids?.length) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, context.signal]);
    const jobs = createJobRunner(createPublicGateway(context));
    void jobs.execute(operation, { identifiers: [...ids] }, signal, value => decode(value, ids))
      .then(({ data }) => { if (!signal.aborted) setResolved({ ids, names: data }); })
      .catch(() => { if (!signal.aborted) setResolved({ ids, names: empty }); });
    return () => { controller.abort(); jobs.dispose(); };
  }, [context, enabled, ids]);
  const pending = !!enabled && !!ids?.length && resolved?.ids !== ids;
  return { pending, names: enabled && resolved && resolved.ids === ids ? resolved.names : empty };
}
