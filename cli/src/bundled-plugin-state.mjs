import { lstat, mkdir, rmdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicRename, readJson } from './paths.mjs';

export async function openBundledPluginState(directory) {
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'bundled-plugins-state.json');
  const lock = join(directory, 'bundled-plugins-state.lock');
  try {
    await mkdir(lock);
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error(
        '随附插件初始化正在执行；若上次异常退出，请先核对用户目录中的 bundled-plugins-state.lock',
      );
    throw error;
  }
  const temporary = join(lock, 'state.json');
  const close = async () => {
    await unlink(temporary).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(lock);
  };
  try {
    let data;
    try {
      data = await readJson(path);
    } catch (error) {
      if (error.code !== 'ENOENT')
        throw new Error('随附插件安装记录无法读取，保留原文件并跳过自动安装');
      data = { format_version: 1, plugins: [] };
    }
    const records = new Map();
    if (data.format_version !== 1 || !Array.isArray(data.plugins) || data.plugins.length > 128)
      throw new Error('随附插件安装记录格式无效，保留原文件并跳过自动安装');
    for (const record of data.plugins) {
      if (
        !record ||
        typeof record.id !== 'string' ||
        !/^[a-z0-9][a-z0-9._-]{0,98}$/.test(record.id) ||
        record.id.startsWith('builtin.') ||
        records.has(record.id) ||
        !['installed', 'pending', 'retry'].includes(record.state) ||
        (record.expected_revision !== undefined &&
          (typeof record.expected_revision !== 'string' || !/^[a-f0-9]{64}$/.test(record.expected_revision))) ||
        (record.artifact_id !== undefined &&
          (typeof record.artifact_id !== 'string' ||
            !/^[A-Za-z0-9._-]{1,200}$/.test(record.artifact_id))) ||
        (record.data_directory !== undefined &&
          (typeof record.data_directory !== 'string' ||
            record.data_directory.length > 4096 ||
            /[\u0000-\u001f]/.test(record.data_directory))) ||
        (record.job_id !== undefined &&
          (typeof record.job_id !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(record.job_id)))
      )
        throw new Error('随附插件安装记录内容无效，保留原文件并跳过自动安装');
      records.set(record.id, record);
    }
    return {
      get: (id) => records.get(id),
      async set(id, record) {
        if (JSON.stringify(records.get(id)) === JSON.stringify({ id, ...record })) return;
        records.set(id, { id, ...record });
        if (records.size > 128) throw new Error('随附插件安装记录超过128项');
        try {
          const metadata = await lstat(path);
          if (!metadata.isFile() || metadata.isSymbolicLink())
            throw new Error('安装记录必须为普通文件');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        const bytes =
          JSON.stringify({ format_version: 1, plugins: [...records.values()] }, null, 2) + '\n';
        if (Buffer.byteLength(bytes) > 65536) throw new Error('随附插件安装记录超过64KiB');
        await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
        await atomicRename(temporary, path);
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
