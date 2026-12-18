import { isDeepStrictEqual } from 'node:util';
import { compatibleDependencyVersion } from './dependencies.mjs';
import { verifiedOfficialSources } from './official-sources.mjs';

export function completeOfficialSources(release, platform = 'win32-x64') {
  const completed = structuredClone(release);
  for (const dependency of completed.dependencies?.dependencies ?? []) {
    for (const source of verifiedOfficialSources(dependency.id, dependency.version_requirement)) {
      if (source.platform !== platform && source.platform !== 'any') continue;
      if (
        typeof dependency.version_requirement !== 'string' ||
        !compatibleDependencyVersion(dependency.version_requirement, source.version)
      )
        continue;
      const entries = Object.keys(source.entries);
      if (
        !Array.isArray(dependency.entries) ||
        entries.length !== dependency.entries.length ||
        !entries.every((entry) => dependency.entries.includes(entry))
      )
        continue;
      if ((dependency.sources ?? []).some((existing) => isDeepStrictEqual(existing, source)))
        continue;
      dependency.sources ??= [];
      dependency.sources.push(source);
    }
  }
  return completed;
}
