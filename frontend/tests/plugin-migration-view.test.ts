import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';
import { cn } from '../src/utils/classnames.ts';
import type { MigrationPhase, MigrationState } from '../plugins/marketplace/src/workbench/migration/model.ts';
import type { MigrationPresentation } from '../plugins/marketplace/src/workbench/migration/presentation.ts';

const presentation: MigrationPresentation = {
  targetId: 'ai-assistant.release', targetLabel: 'AI 助手', version: '0.2.0', enabled: true,
  sources: [
    { key: 'server:ai-assistant', label: 'AI 助手服务', kindLabel: '服务器组件', stateLabel: '已启用' },
    { key: 'browser:deviceforge_ai', label: 'AI 助手面板', kindLabel: '浏览器组件', stateLabel: '已停用' },
  ],
  configurations: [
    { key: 'server:ai-assistant', label: '服务配置', revisionLabel: '修订 server-r17' },
    { key: 'browser:deviceforge_ai', label: '面板配置', revisionLabel: '未提供配置修订' },
    { key: 'server:target-only', label: '新增目标组件', revisionLabel: '未提供配置修订' },
  ],
  issues: [],
};

function migrationState(patch: Partial<MigrationState<unknown>> = {}): MigrationState<unknown> {
  return {
    phase: 'ready', plan: { privateValue: '计划机密值不得显示' }, job: null,
    planLogId: 'plan-log-original', submitLogId: null, queryLogId: null,
    error: null, querying: false, history: [], ...patch,
  };
}

function job(status: NonNullable<MigrationState<unknown>['job']>['status'] = 'running') {
  return { id: 'migration-original-job', operation: 'installation.migrate', status,
    created_at: 1, input: { secret: '任务输入不得显示' } };
}

function button(target: ParentNode, label: string): HTMLButtonElement {
  const found = [...target.querySelectorAll<HTMLButtonElement>('button')]
    .find((entry) => entry.textContent?.trim() === label);
  assert.ok(found, `未找到迁移动作：${label}`);
  return found;
}

function actionLabels(target: ParentNode): readonly (string | null)[] {
  return [...target.querySelectorAll('[data-migration-actions] button')].map((entry) => entry.textContent);
}

test('迁移展示视图使用真实公共按钮并仅分发当前状态允许的动作', async (unit) => {
  const browser = new JSDOM('<!doctype html><html><body><main></main></body></html>', { pretendToBeVisual: true });
  Object.defineProperty(browser.window, 'matchMedia', { configurable: true, value: () => ({
    matches: true, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }) });
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const globals: Record<string, unknown> = {
    window: browser.window, document: browser.window.document,
    HTMLElement: browser.window.HTMLElement, Element: browser.window.Element,
    SVGElement: browser.window.SVGElement,
    requestAnimationFrame: browser.window.requestAnimationFrame.bind(browser.window),
    cancelAnimationFrame: browser.window.cancelAnimationFrame.bind(browser.window),
    getComputedStyle: browser.window.getComputedStyle.bind(browser.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  const rootUrl = new URL('../', import.meta.url);
  const hooks = registerHooks({ load(url, context, nextLoad) {
    if (!url.startsWith(rootUrl.href) || !url.endsWith('.tsx')) return nextLoad(url, context);
    return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      fileName: fileURLToPath(url), compilerOptions: { target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    }).outputText };
  } });
  const target = browser.window.document.querySelector('main');
  assert.ok(target);
  const root = createRoot(target);
  const errors: unknown[][] = [];
  unit.mock.method(console, 'error', (...values: unknown[]) => { errors.push(values); });
  unit.mock.method(globalThis, 'fetch', async () => { throw new Error('展示单元禁止真实请求'); });
  const calls = { confirm: 0, preflight: 0, query: 0, directory: 0, back: 0 };
  const copies: { label: string; value: string }[] = [];
  saved.set('__DEVICEFORGE_HOST_UI__', Object.getOwnPropertyDescriptor(globalThis, '__DEVICEFORGE_HOST_UI__'));
  try {
    const { Button } = await import('../src/components/Button/index.tsx');
    Object.defineProperty(globalThis, '__DEVICEFORGE_HOST_UI__', {
      configurable: true, value: { Button, cn },
    });
    const { MigrationView } = await import('../plugins/marketplace/src/workbench/migration/view.tsx');
    const onCopy = (label: string, value: string) => { copies.push({ label, value }); };
    async function render(state = migrationState(), value = presentation, checkingDirectory = false, withCopy = true) {
      await act(async () => { root.render(createElement(MigrationView, {
        state, presentation: value, checkingDirectory,
        onConfirm: () => { calls.confirm++; }, onPreflight: () => { calls.preflight++; },
        onQuery: () => { calls.query++; }, onCheckDirectory: () => { calls.directory++; },
        onBack: () => { calls.back++; },
        ...(withCopy ? { onCopy } : {}),
      })); });
    }
    const click = async (label: string) => { await act(async () => { button(target, label).click(); }); };

    await unit.test('渲染不提交，当前无阻断计划经显式确认才分发一次', async () => {
      await render();
      assert.deepEqual(calls, { confirm: 0, preflight: 0, query: 0, directory: 0, back: 0 });
      assert.equal(button(target, '保留配置并合并').disabled, false);
      assert.equal(button(target, '保留配置并合并').dataset.slot, 'button');
      await click('保留配置并合并');
      assert.equal(calls.confirm, 1);
      assert.doesNotMatch(target.textContent ?? '', /计划机密值不得显示/u);
    });

    await unit.test('阻断、缺少计划或查询和目录核对忙碌均不能确认，普通警告不增加门槛', async () => {
      const blocked: MigrationPresentation = { ...presentation, issues: [{ key: 'changed', message: '配置修订已变化', blocking: true }] };
      await render(migrationState(), blocked);
      assert.equal(button(target, '保留配置并合并').disabled, true);
      assert.match(target.textContent ?? '', /配置修订已变化/u);
      assert.ok(button(target, '保留配置并合并').getAttribute('aria-describedby'));
      await click('保留配置并合并');
      assert.equal(calls.confirm, 1);
      await render(migrationState({ phase: 'blocked' }), blocked);
      await click('重新预检');
      assert.equal(calls.preflight, 1);
      for (const state of [migrationState({ plan: null }), migrationState({ querying: true })]) {
        await render(state);
        assert.equal(button(target, '保留配置并合并').disabled, true);
      }
      await render(migrationState(), presentation, true);
      assert.equal(button(target, '保留配置并合并').disabled, true);
      await render(migrationState(), { ...presentation, issues: [{ key: 'optional', message: 'SDK 为独立可选发布', blocking: false }] });
      assert.equal(button(target, '保留配置并合并').disabled, false);
    });

    await unit.test('预检和提交即时呈现忙碌且不提供确认，返回由控制器接收', async () => {
      const phases: readonly MigrationPhase[] = ['checking', 'submitting'];
      for (const phase of phases) {
        await render(migrationState({ phase }));
        assert.equal(target.querySelector('[role="status"]')?.getAttribute('aria-busy'), 'true');
        assert.equal(actionLabels(target).includes('保留配置并合并'), false);
        await click('停止等待并返回');
      }
      assert.equal(calls.back, 2);
      assert.match(target.textContent ?? '', /不代表迁移已取消或回滚/u);
    });

    await unit.test('已知任务的未知结果只查询原任务，查询中及失败后持续保留身份与日志', async () => {
      const state = migrationState({ phase: 'unknown', job: job(), submitLogId: 'submit-log-original',
        queryLogId: 'query-log-original', error: new Error('普通请求失败不得重复展示') });
      await render(state);
      const before = { ...calls };
      await click('查询原任务');
      assert.deepEqual(calls, { ...before, query: before.query + 1 });
      for (const text of ['migration-original-job', 'plan-log-original', 'submit-log-original', 'query-log-original', 'installation.migrate'])
        assert.ok(target.textContent?.includes(text));
      assert.deepEqual(actionLabels(target), ['查询原任务', '返回']);
      await render({ ...state, querying: true });
      assert.equal(button(target, '正在查询原任务').disabled, true);
      await click('正在查询原任务');
      assert.equal(calls.query, before.query + 1);
      assert.match(target.textContent ?? '', /尚未确认原任务终态/u);
      await render(state);
      assert.ok(target.textContent?.includes('migration-original-job'));
      assert.doesNotMatch(target.textContent ?? '', /普通请求失败不得重复展示|任务输入不得显示/u);
    });

    await unit.test('未获任务身份只核对安装目录，不猜测任务且保留核对能力边界', async () => {
      const state = migrationState({ phase: 'unknown', submitLogId: 'submit-without-job' });
      await render(state);
      const before = { ...calls };
      await click('核对安装目录');
      assert.deepEqual(calls, { ...before, directory: before.directory + 1 });
      assert.deepEqual(actionLabels(target), ['核对安装目录', '返回']);
      assert.match(target.textContent ?? '', /不能证明本次提交成功/u);
      assert.match(target.textContent ?? '', /submit-without-job/u);
      await render(state, presentation, true);
      assert.equal(button(target, '正在核对安装目录').disabled, true);
      assert.match(target.textContent ?? '', /未收到任务 ID/u);
    });

    await unit.test('运行中支持手动查询，不估算任务进度', async () => {
      await render(migrationState({ phase: 'running', job: job('queued') }));
      const before = calls.query;
      await click('查询原任务');
      assert.equal(calls.query, before + 1);
      assert.match(target.textContent ?? '', /queued/u);
      assert.equal(target.querySelector('[role="progressbar"]'), null);
      assert.equal(target.querySelector('progress'), null);
      assert.doesNotMatch(target.textContent ?? '', /\d+%/u);
    });

    await unit.test('失败后重新预检并保留任务元数据，普通错误和成功不生成正文结果栏', async () => {
      await render(migrationState({ phase: 'failed', job: job('failed'), submitLogId: 'failed-submit-log',
        error: new Error('错误正文不得重复'), history: [{ phase: 'failed', jobId: 'old-job', planLogId: null,
          submitLogId: null, queryLogId: null, error: '历史错误正文不得展示' }] }));
      const before = calls.preflight;
      await click('重新预检');
      assert.equal(calls.preflight, before + 1);
      assert.match(target.textContent ?? '', /failed-submit-log/u);
      assert.doesNotMatch(target.textContent ?? '', /错误正文不得重复|历史错误正文不得展示|操作结果|最近返回结果/u);
      await render(migrationState({ phase: 'succeeded', job: job('succeeded') }));
      assert.deepEqual(actionLabels(target), ['返回']);
      assert.doesNotMatch(target.textContent ?? '', /操作结果|最近返回结果/u);
      await render(migrationState({ phase: 'idle', plan: null, planLogId: null }));
      assert.equal(target.querySelector('[data-migration-evidence]'), null);
      await click('开始预检');
      assert.equal(calls.preflight, before + 2);
    });

    await unit.test('目标同组展示全目标组件的原身份与修订，来源保持紧凑且不读取载荷', async () => {
      await render();
      const decision = target.querySelector('[data-migration-decision]'); assert.ok(decision);
      const sources = target.querySelector('[data-migration-sources]'); assert.ok(sources);
      const configurations = decision.querySelector('[data-migration-plan]'); assert.ok(configurations);
      assert.equal(sources.querySelector('[data-migration-configuration]'), null);
      assert.equal(sources.querySelectorAll('li').length, presentation.sources.length);
      assert.match(configurations.textContent ?? '', /合并后的组件与配置/u);
      assert.deepEqual([...configurations.querySelectorAll('dd')].map((entry) => entry.textContent),
        presentation.configurations.map((entry) => entry.key));
      assert.match(configurations.textContent ?? '', /server:target-only/u);
      const details = target.querySelector<HTMLDetailsElement>('[data-migration-configuration]');
      assert.ok(details);
      assert.equal(details.open, false);
      const summary = details.querySelector('summary'); assert.ok(summary);
      await act(async () => { summary.click(); });
      assert.equal(details.open, true);
      assert.match(details.textContent ?? '', /server:ai-assistant/u);
      assert.match(details.textContent ?? '', /修订 server-r17/u);
      assert.match(target.textContent ?? '', /未提供配置修订/u);
      assert.doesNotMatch(configurations.textContent ?? '', /已验证|验证无变化|不存在配置/u);
      assert.doesNotMatch(target.textContent ?? '', /计划机密值不得显示|任务输入不得显示/u);
      assert.equal(target.querySelector('input, textarea'), null);
      await render(migrationState(), { ...presentation, configurations: [] });
      assert.equal(target.querySelector('[data-migration-configuration]'), null);
      assert.doesNotMatch(target.textContent ?? '', /合并后的组件与配置/u);
    });

    await unit.test('复制按钮可聚焦且仅将真实任务和日志的准确原值交给回调一次', async () => {
      const state = migrationState({ phase: 'unknown', job: { ...job(), id: '  job-original-\u4e2d\u6587  ' },
        planLogId: ' plan-log-original ', submitLogId: '\nsubmit-log-original\t', queryLogId: 'query-log-original' });
      await render(state);
      const expected = [
        { label: '任务 ID', value: state.job?.id },
        { label: '计划日志 ID', value: state.planLogId },
        { label: '提交日志 ID', value: state.submitLogId },
        { label: '查询日志 ID', value: state.queryLogId },
      ];
      const evidence = target.querySelector('[data-migration-evidence]'); assert.ok(evidence);
      assert.deepEqual([...evidence.querySelectorAll('button')].map((entry) => entry.getAttribute('aria-label')),
        expected.map((entry) => `复制${entry.label}`));
      const before = copies.length;
      for (const entry of expected) {
        const copyButton: HTMLButtonElement | null = evidence.querySelector<HTMLButtonElement>(`button[aria-label="复制${entry.label}"]`);
        assert.ok(copyButton);
        assert.equal(copyButton.disabled, false);
        assert.equal(copyButton.tabIndex, 0);
        copyButton.focus();
        assert.equal(browser.window.document.activeElement, copyButton);
        await act(async () => { copyButton.click(); });
      }
      assert.deepEqual(copies.slice(before), expected);
      assert.deepEqual(actionLabels(target), ['查询原任务', '返回']);
      assert.doesNotMatch(target.textContent ?? '', /已复制|复制成功|复制失败|操作结果/u);
      await render(state, presentation, false, false);
      assert.equal(target.querySelector('[data-migration-evidence] button'), null);
      assert.match(target.textContent ?? '', /job-original-中文/u);
      await render(migrationState({ phase: 'unknown', job: { ...job(), id: ' \n ' },
        planLogId: null, submitLogId: 'submit-only', queryLogId: ' \t ' }));
      assert.deepEqual([...target.querySelectorAll('[data-migration-evidence] button')].map((entry) => entry.getAttribute('aria-label')),
        ['复制提交日志 ID']);
      assert.doesNotMatch(target.querySelector('[data-migration-evidence]')?.textContent ?? '', /任务 ID|操作|任务状态|查询日志 ID/u);
    });

    await unit.test('减少动态时计划直接交给提交等待及真实任务，标题与目标ID保持同一节点', async () => {
      await render();
      const decision = target.querySelector('[data-migration-decision]'); assert.ok(decision);
      const heading = target.querySelector('[data-migration-target] h2'); assert.ok(heading);
      const identity = target.querySelector('[data-migration-target-id]'); assert.ok(identity);
      assert.equal(decision.querySelector('[data-migration-handoff]')?.getAttribute('data-migration-handoff'), 'plan');
      assert.ok(decision.querySelector('[data-migration-configuration]'));
      assert.equal(target.querySelector('[data-migration-transition]'), null);
      await render(migrationState({ phase: 'submitting' }));
      assert.equal(decision.querySelector('[data-migration-handoff]')?.getAttribute('data-migration-handoff'), 'submission');
      assert.equal(decision.querySelector('[data-migration-configuration]'), null);
      assert.equal(target.querySelector('[role="status"]')?.getAttribute('aria-busy'), 'true');
      assert.match(decision.textContent ?? '', /正在等待受理回执/u);
      assert.doesNotMatch(decision.querySelector('[data-migration-evidence]')?.textContent ?? '', /任务 ID|任务状态|installation\.migrate/u);
      await render(migrationState({ phase: 'unknown', submitLogId: 'submit-without-receipt' }));
      assert.equal(decision.querySelector('[data-migration-handoff]')?.getAttribute('data-migration-handoff'), 'submission');
      assert.doesNotMatch(decision.querySelector('[data-migration-evidence]')?.textContent ?? '', /任务 ID|任务状态/u);
      const state = migrationState({ phase: 'running', job: job('queued'), submitLogId: 'real-submission-log' });
      await render(state);
      assert.equal(decision.querySelector('[data-migration-handoff]')?.getAttribute('data-migration-handoff'), 'task');
      assert.equal(decision.querySelector('[data-migration-configuration]'), null);
      assert.match(decision.querySelector('[data-migration-evidence]')?.textContent ?? '', /migration-original-job|queued|real-submission-log/u);
      const evidence = decision.querySelector('[data-migration-evidence]'); assert.ok(evidence);
      await render({ ...state, phase: 'unknown', querying: true });
      assert.equal(decision.querySelector('[data-migration-evidence]'), evidence);
      assert.equal(target.querySelector('[data-migration-target] h2'), heading);
      assert.equal(target.querySelector('[data-migration-target-id]'), identity);
      assert.equal(identity.textContent, presentation.targetId);
    });

    await unit.test('所有阶段保留同一目标标题和ID节点，启停未知不冒充已启用，长身份完整可读', async () => {
      await render();
      const targetHeader = target.querySelector('[data-migration-target]');
      const heading = targetHeader?.querySelector('h2'); assert.ok(heading);
      const identity = targetHeader?.querySelector('[data-migration-target-id]'); assert.ok(identity);
      const phases: readonly MigrationPhase[] = ['checking', 'submitting', 'running', 'unknown', 'failed', 'succeeded', 'blocked'];
      for (const phase of phases) {
        const state = migrationState({ phase, job: job() });
        await render(state);
        assert.equal(target.querySelector('[data-migration-target] h2'), heading);
        assert.equal(target.querySelector('[data-migration-target-id]'), identity);
        assert.equal(heading.textContent, 'AI 助手');
        assert.equal(identity.textContent, presentation.targetId);
      }
      const longLabel = '长名称复合发布'.repeat(24);
      const longId = 'target-release-'.repeat(24);
      await render(migrationState(), { ...presentation, targetId: longId, targetLabel: longLabel, enabled: null });
      assert.equal(heading.textContent, longLabel);
      assert.equal(identity.textContent, longId);
      assert.ok(identity.classList.contains('[overflow-wrap:anywhere]'));
      assert.equal(heading.classList.contains('[overflow-wrap:anywhere]'), true);
      assert.match(target.textContent ?? '', /启停状态待核对/u);
      assert.doesNotMatch(target.textContent ?? '', /合并后启用/u);
      await render(migrationState(), { ...presentation, enabled: false });
      assert.match(target.textContent ?? '', /合并后停用/u);
    });

    await unit.test('布局依据嵌入容器宽度重排，操作位于风险和证据之后且无覆盖滚动层', async () => {
      await render(migrationState(), { ...presentation, issues: [{ key: 'risk', message: '核对保留配置', blocking: false }] });
      const view = target.querySelector('[data-migration-view]'); assert.ok(view);
      const columns = target.querySelector('[data-migration-columns]'); assert.ok(columns);
      assert.ok(view.classList.contains('@container/migration'));
      assert.ok(columns.classList.contains('@min-[1080px]/migration:grid-cols-[360px_minmax(0,1fr)]'));
      assert.ok(columns.classList.contains('gap-6'));
      const actions = target.querySelector('[data-migration-actions]'); assert.ok(actions);
      assert.ok(actions.classList.contains('flex-col'));
      assert.ok(actions.classList.contains('@min-[600px]/migration:flex-row'));
      const issue = target.querySelector('[aria-label="迁移预检事项"]'); assert.ok(issue);
      const evidence = target.querySelector('[data-migration-evidence]'); assert.ok(evidence);
      assert.ok(issue.compareDocumentPosition(actions) & browser.window.Node.DOCUMENT_POSITION_FOLLOWING);
      assert.ok(evidence.compareDocumentPosition(actions) & browser.window.Node.DOCUMENT_POSITION_FOLLOWING);
      for (const element of target.querySelectorAll('[class]')) {
        const classes = element.getAttribute('class') ?? '';
        assert.doesNotMatch(classes, /(?:^|\s)(?:fixed|sticky|absolute|overflow-y-auto|overflow-hidden|max-h-\S+)(?:\s|$)/u);
      }
    });
    assert.deepEqual(errors, []);
  } finally {
    await act(async () => { root.unmount(); });
    hooks.deregister();
    browser.window.close();
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});

test('展示边界独立，Motion按证据阶段收拢再入场且减少动态直接替换', () => {
  const source = readFileSync(new URL('../plugins/marketplace/src/workbench/migration/view.tsx', import.meta.url), 'utf8');
  const types = readFileSync(new URL('../plugins/marketplace/src/workbench/migration/presentation.ts', import.meta.url), 'utf8');
  assert.match(source, /from '@deviceforge\/plugin-sdk'/u);
  assert.doesNotMatch(source, /from ['"][^'"]*(?:src\/app|src\/components|generated|services\/api)/u);
  assert.match(source, /layout=\{reducedMotion \? false : true\}/u);
  assert.match(source, /duration: reducedMotion \? 0 : 0\.18/u);
  assert.match(source, /reducedMotion \? evidence : <AnimatePresence mode="wait" initial=\{false\}>/u);
  assert.match(source, /<motion\.div key=\{evidenceStage\} data-migration-transition=\{evidenceStage\}/u);
  assert.match(source, /initial=\{\{ opacity: 0, height: 0 \}\} animate=\{\{ opacity: 1, height: 'auto' \}\}/u);
  const handoff = source.match(/exit=\{\{ opacity: 0, height: 0 \}\} transition=\{\{ duration: ([0-9.]+), ease: 'easeOut' \}\}/u);
  assert.ok(handoff);
  assert.equal(Number(handoff[1]) * 2, 0.18, '串行退出与进入的总时长应为 180 毫秒');
  assert.match(source, /initial=\{false\}/u);
  assert.match(source, /motion-reduce:animate-none/u);
  assert.doesNotMatch(source, /state\.(?:error|history)|JSON\.stringify|state\.job\?\.(?:input|output|error)/u);
  assert.doesNotMatch(source, /navigator\.clipboard|host\.message|Toast|toast/u);
  assert.match(types, /readonly targetId: string;/u);
  assert.doesNotMatch(types, /\b(?:import|Dto|DTO)\b/u);
});
