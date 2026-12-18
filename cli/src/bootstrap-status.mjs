const identifier = (value) =>
  typeof value === 'string' &&
  /^[a-z0-9][a-z0-9._-]{0,98}$/.test(value) &&
  !value.startsWith('builtin.');

export function createBootstrapStatus(plugins) {
  if (!Array.isArray(plugins) || plugins.length > 128)
    throw new Error('随附插件状态要求最多128个插件');
  const ids = Array.from(plugins, (plugin) => plugin?.id);
  if (ids.some((id) => !identifier(id)) || new Set(ids).size !== ids.length)
    throw new Error('随附插件状态要求不重复的有效插件 ID');
  const initial = Object.freeze(ids);
  let current = Object.freeze({
    format_version: 1,
    state: ids.length ? 'pending' : 'complete',
    revision: 0,
    remaining: initial,
  });

  function transition(state) {
    if (['complete', 'failed'].includes(current.state) || current.state === state)
      return current;
    current = Object.freeze({
      format_version: 1,
      state,
      revision: current.revision + 1,
      remaining: state === 'complete' ? Object.freeze([]) : current.remaining,
    });
    return current;
  }

  return Object.freeze({
    snapshot: () => current,
    start: () => transition('running'),
    installed(id) {
      if (current.state !== 'running' || !current.remaining.includes(id)) return current;
      current = Object.freeze({ ...current, revision: current.revision + 1,
        remaining: Object.freeze(current.remaining.filter((item) => item !== id)) });
      return current;
    },
    complete: () => transition('complete'),
    fail: () => transition('failed'),
  });
}
