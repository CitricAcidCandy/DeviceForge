import type {
  ApiResult,
  DependencyChangeDto,
  DependencyIssueViewDto,
  DependencyPolicyDto,
  DependencyRepairActionDto,
  DependencyRepairActionKindDto,
  DependencyRepairChangeDto,
  DependencyRepairPlanDto,
  DependencyTargetDto,
  JobEventDto,
  PluginDependenciesDto,
} from '../../api/index.ts';
import type { JobOptions, JobTicket, TaskRecord } from '@deviceforge/business-kit/jobs';

export type DependencyTarget = Readonly<DependencyTargetDto>;
export type DependencyPolicy = DependencyPolicyDto;
export type DependencyIssueView = Readonly<DependencyIssueViewDto>;
export type DependencyRepairActionKind = DependencyRepairActionKindDto;
export type DependencyRepairAction = Readonly<Omit<DependencyRepairActionDto, 'dependency_ids'>> & {
  readonly dependency_ids: readonly string[];
};
export type DependencyRepairPlan = Readonly<{
  issues: readonly DependencyIssueView[];
  actions: readonly DependencyRepairAction[];
}>;
export type PluginDependency = Readonly<import('../../api/plugin-dependencies.ts').DependencyResponse['dependencies'][number]>;
export type PluginDependenciesView = Readonly<Omit<PluginDependenciesDto, 'dependencies' | 'target' | 'repair_plan'>> & {
  readonly target: DependencyTarget;
  readonly dependencies: readonly PluginDependency[];
  readonly repair_plan: DependencyRepairPlan;
};

export type DependencyCommand = Readonly<Omit<DependencyChangeDto, 'dependency_ids'>> & {
  readonly target: DependencyTarget;
  readonly dependency_ids?: Readonly<NonNullable<DependencyChangeDto['dependency_ids']>>;
};

export type DependencyRepairCommand = Readonly<Omit<DependencyRepairChangeDto, 'dependency_ids'>> & {
  readonly target: DependencyTarget;
  readonly dependency_ids?: Readonly<NonNullable<DependencyRepairChangeDto['dependency_ids']>>;
};

export interface DependencyIssue {
  readonly message: string;
  readonly logId: string | null;
}

export interface PluginDependenciesState {
  readonly phase: 'idle' | 'loading' | 'scanning' | 'installing' | 'repairing' | 'querying';
  readonly result: ApiResult<PluginDependenciesView> | null;
  readonly stale: boolean;
  readonly job: TaskRecord | null;
  readonly progress: NonNullable<JobEventDto['progress']> | null;
  readonly logId: string | null;
  readonly ticket: JobTicket | null;
  readonly notice: string | null;
  readonly issues: readonly DependencyIssue[];
}

export interface PluginDependenciesOptions extends JobOptions {
  readonly waitTimeoutMs?: number;
}

export type { DependencyRepairPlanDto };
