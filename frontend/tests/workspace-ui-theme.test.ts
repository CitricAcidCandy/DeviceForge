import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { compile } from 'tailwindcss';
import { cn } from '../src/utils/classnames.ts';
import { publicWorkspaceTheme } from '../scripts/workspace-ui-theme.ts';

test('独立插件主题只包含公开令牌和显式暗色变体，不复制宿主业务规则', async () => {
  const source = await readFile(new URL('../src/app/styles.css', import.meta.url), 'utf8');
  const theme = publicWorkspaceTheme(source);
  assert.equal(theme.formatVersion, 1);
  assert.match(theme.theme, /--color-ink: var\(--text-strong\)/);
  assert.match(theme.theme, /--shadow-pop:/);
  assert.match(theme.theme, /--text-sm: 0\.9375rem/);
  assert.match(theme.theme, /@custom-variant dark/);
  assert.doesNotMatch(theme.theme, /:root|product-page|@import|prefers-color-scheme/);
});
test('插件可用公开主题生成 Studio 工具类，值仍由运行时主题提供', async () => {
  const source = await readFile(new URL('../src/app/styles.css', import.meta.url), 'utf8');
  const theme = publicWorkspaceTheme(source);
  const compiler = await compile(`${theme.theme}\n@tailwind utilities;`);
  const css = compiler.build([
    'bg-studio-scope', 'text-studio-signal', 'text-studio-hero', 'font-studio-mono',
    'bg-surface-chrome', 'bg-studio-sidebar', 'bg-studio-selected', 'bg-studio-stage', 'bg-success-dot',
    'bg-studio-action-soft', 'text-studio-action-ink', 'bg-studio-tag',
    'bg-studio-black', 'text-studio-white', 'bg-studio-lime', 'text-studio-muted', 'border-studio-divider',
    'px-studio-gutter', 'px-studio-compact', 'rounded-studio',
    'stroke-studio-series-cpu', 'stroke-studio-series-pss', 'stroke-studio-series-rss',
  ]);
  for (const series of ['cpu', 'pss', 'rss']) {
    assert.ok(css.includes(`stroke: var(--studio-series-${series})`));
  }
  assert.match(css, /background-color: var\(--studio-scope\)/);
  for (const name of ['black', 'white', 'lime', 'muted', 'divider']) assert.ok(css.includes(`var(--studio-${name})`));
  assert.match(source, /--studio-lime: #c6fa68;/);
  assert.match(source, /--studio-selected: #e9ebf2;/);
  assert.match(source, /--studio-stage: #ededed;/);
  assert.match(css, /background-color: var\(--studio-stage\)/);
  assert.match(source, /--studio-action-soft: #f0f1f6;/);
  assert.match(source, /--studio-navigation: #312d4a;/);
  assert.match(source, /--accent: var\(--studio-selected\);/);
  assert.match(source, /--secondary: var\(--studio-action-soft\);/);
  assert.match(source, /--muted: var\(--studio-scope\);/);
  assert.match(source, /--border: var\(--studio-tag\);/);
  assert.match(source, /--studio-black: #191831;/);
  for (const token of ['surface-chrome', 'studio-sidebar', 'studio-selected', 'success-dot', 'studio-action-soft', 'studio-tag']) {
    assert.ok(css.includes(`background-color: var(--${token})`), `缺少背景映射 ${token}`);
  }
  assert.match(css, /color: var\(--studio-action-ink\)/);
  assert.match(css, /color: var\(--studio-signal\)/);
  assert.match(css, /font-size: var\(--studio-hero\)/);
  assert.match(css, /line-height: .*var\(--studio-hero-line-height\)/);
  assert.match(css, /font-family: var\(--font-mono\)/);
  assert.match(css, /padding-inline: var\(--studio-gutter\)/);
  assert.match(css, /padding-inline: var\(--studio-compact\)/);
  assert.match(css, /border-radius: var\(--studio-radius\)/);
  for (const [, token] of theme.theme.matchAll(/var\((--studio-[\w-]+)\)/g)) {
    assert.ok(source.includes(`${token}: `), `缺少默认值 ${token}`);
  }
});
test('Studio 排版与颜色独立合并，允许插件替换单项', () => {
  assert.equal(cn('text-ink text-studio-meta', 'text-studio-value'), 'text-ink text-studio-value');
  assert.equal(cn('text-studio-display text-body', 'text-studio-signal'), 'text-studio-display text-studio-signal');
  assert.equal(cn('text-studio-page', 'text-sm'), 'text-sm');
  assert.equal(cn('px-4 rounded-lg', 'px-studio-gutter rounded-studio'), 'px-studio-gutter rounded-studio');
});
test('主题派生拒绝选择器和非令牌声明，不静默发布一份不完整默认主题', () => {
  assert.throws(() => publicWorkspaceTheme('@theme inline { .private { color: red; } }'), /主题令牌/);
  assert.throws(() => publicWorkspaceTheme('@theme inline { color: red; }'), /只能包含命名令牌/);
});
