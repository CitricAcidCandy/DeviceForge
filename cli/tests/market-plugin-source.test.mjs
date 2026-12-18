import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOptions, DEFAULT_MARKETPLACE_URL } from '../src/options.mjs';
import {
  parsePluginInstallSource,
  resolveMarketPluginSource,
} from '../src/market-plugin-source.mjs';
import { installPluginRelease } from '../src/plugin-installations.mjs';

const market = 'http://192.168.50.41:7040';
const revision = 'a'.repeat(64);
const nextRevision = 'b'.repeat(64);
const environment = { DEVICEFORGE_DATA_DIR: 'G:/临时/deviceforge-market-options-unused' };
const options = (args, overrides = {}) => parseOptions(args, { ...environment, ...overrides });
const release = (version = '1.0.0', resource = revision, overrides = {}) => ({
  metadata_version: 1,
  id: 'demo',
  kind: 'plugin',
  version,
  visibility: 'market',
  resource_id: resource,
  details: { release_format_version: 2, host_api_version: 2 },
  ...overrides,
});
const page = (entries, { total = entries.length, offset = 0, limit = 100 } = {}) => ({
  entries,
  total,
  offset,
  limit,
});
const response = (value) => Response.json(value);
const catalog = (entries) => async () => response(page(entries));
const lookup = (source = 'demo', extra = {}) => ({ source, marketplaceUrl: market, ...extra });

test('ID安装支持省略版本、latest及具体版本，默认不加载用户根配置', () => {
  for (const source of ['demo', 'demo@latest', 'demo@1.2.3', 'demo@1.2.3-rc.1+build.7']) {
    const result = options(['plugin', 'install', source]);
    assert.equal(result.source, source);
    assert.equal(result.marketplaceUrl, DEFAULT_MARKETPLACE_URL);
    assert.equal(result.apiUrl, 'http://127.0.0.1:7030');
    assert.equal(result.command, 'plugin.install');
  }
});

test('市场地址优先命令行、环境变量、既有默认值，支持独立宿主地址', () => {
  assert.equal(
    options(['plugin', 'install', 'demo'], { DEVICEFORGE_MARKETPLACE_URL: `${market}/` })
      .marketplaceUrl,
    market,
  );
  const result = options(
    [
      'plugin',
      'install',
      'demo',
      '--marketplace-url',
      `${market}/team/`,
      '--api-url',
      'http://host.test:7030',
    ],
    { DEVICEFORGE_MARKETPLACE_URL: 'invalid', DEVICEFORGE_API_URL: 'http://unused.test' },
  );
  assert.equal(result.marketplaceUrl, `${market}/team`);
  assert.equal(result.apiUrl, 'http://host.test:7030');
  assert.throws(
    () => options(['plugin', 'install', 'demo'], { DEVICEFORGE_MARKETPLACE_URL: 'invalid' }),
    /市场地址/,
  );
});

test('ID更新必须匹配发布ID并携带实际旧修订', () => {
  const result = options([
    'plugin',
    'update',
    'demo',
    'demo@1.2.3',
    '--expected-revision',
    revision,
    '--marketplace-url',
    market,
  ]);
  assert.equal(result.updateId, 'demo');
  assert.equal(result.expectedRevision, revision);
  assert.equal(result.source, 'demo@1.2.3');
  assert.equal(result.marketplaceUrl, market);
  for (const args of [
    ['plugin', 'update', 'demo', 'demo'],
    ['plugin', 'update', 'demo', 'demo', '--expected-revision', 'invalid'],
    ['plugin', 'update', 'demo', 'other', '--expected-revision', revision],
  ])
    assert.throws(() => options(args), /修订|expected-revision|不一致/);
});

test('仅install和update新增市场参数，list及其他插件命令拒绝', () => {
  for (const args of [
    ['plugin', 'list'],
    ['plugin', 'cleanup'],
    ['plugin', 'install-legacy', 'demo'],
    ['plugin', 'list-legacy'],
    ['plugin', 'dependencies', 'release', 'demo'],
    ['config', 'show'],
  ])
    assert.throws(() => options([...args, '--marketplace-url', market]));
  assert.throws(() =>
    options(['plugin', 'install', 'demo', '--marketplace-config', 'unused.json']),
  );
  assert.throws(() =>
    options([
      'plugin',
      'install',
      'demo',
      '--marketplace-url',
      market,
      '--marketplace-url',
      market,
    ]),
  );
});

test('URL和离线ZIP保留原来源，环境市场不会混入兼容输入', async () => {
  const url = `${market}/api/v1/resources/${revision}`;
  const online = options(
    [
      'plugin',
      'install',
      url,
      '--release-id',
      'demo',
      '--release-version',
      '1.0.0',
      '--manifest-sha256',
      revision,
    ],
    { DEVICEFORGE_MARKETPLACE_URL: 'invalid' },
  );
  assert.equal(online.releaseId, 'demo');
  assert.equal(await resolveMarketPluginSource(online), url);
  const offline = options(['plugin', 'install', '.\\离线.zip']);
  assert.equal(offline.marketplaceUrl, undefined);
  assert.equal(await resolveMarketPluginSource(offline), '.\\离线.zip');
});

test('来源标记互斥，ID不接受手填身份，URL及ZIP不接受市场地址', () => {
  for (const flag of ['--release-id', '--release-version', '--manifest-sha256']) {
    assert.throws(() => options(['plugin', 'install', 'demo', flag, revision]), /不能混用/);
    assert.throws(() => options(['plugin', 'install', 'offline.zip', flag, revision]), /不能混用/);
  }
  for (const source of ['https://market.test/release.json', 'offline.zip'])
    assert.throws(
      () => options(['plugin', 'install', source, '--marketplace-url', market]),
      /不能混用/,
    );
});

test('拒绝范围、畸形ID、特殊tag和普通TGZ，兼容入口继续接受TGZ', () => {
  for (const source of [
    'demo@',
    'demo@^1.0.0',
    'demo@next',
    'demo@1.2',
    'demo@v1.2.3',
    'demo@1.2.3@other',
    '@scope/demo',
    '../demo',
    'builtin.demo',
    'Demo',
    'demo name',
    'file:demo',
    'demo.tgz',
    'httpsx://market.test/release.json',
  ])
    assert.throws(() => options(['plugin', 'install', source]));
  assert.throws(() => options(['plugin', 'install', 'demo.tar.gz']), /TGZ/);
  assert.equal(options(['plugin', 'install-legacy', 'demo.tgz']).source, 'demo.tgz');
  assert.deepEqual(parsePluginInstallSource('demo@1.2.3+build.1'), {
    kind: 'id',
    id: 'demo',
    version: '1.2.3+build.1',
  });
});

test('latest按语义版本选择最高正式版，输出原marketSource契约', async () => {
  const result = await resolveMarketPluginSource(lookup(), {
    transport: catalog([
      release('1.9.0'),
      release('1.10.0', nextRevision),
      release('2.0.0-rc.1'),
      release('8.0.0', revision, { kind: 'tool' }),
      release('9.0.0', revision, { id: 'demo-extra' }),
      release('7.0.0', revision, { visibility: 'internal' }),
    ]),
  });
  assert.deepEqual(result, {
    kind: 'market',
    source_url: `${market}/api/v1/resources/${nextRevision}`,
    release_id: 'demo',
    version: '1.10.0',
    manifest_sha256: nextRevision,
  });
});

test('完整格式1和2均可解析，显式预发布和构建版本精确选择', async () => {
  for (const version of ['1.0.0-rc.1', '1.0.0+build.1']) {
    const result = await resolveMarketPluginSource(lookup(`demo@${version}`), {
      transport: catalog([
        release('1.0.0'),
        release(version, nextRevision, {
          details: { release_format_version: 1, host_api_version: 2 },
        }),
        release('2.0.0'),
      ]),
    });
    assert.equal(result.version, version);
    assert.equal(result.manifest_sha256, nextRevision);
  }
  await assert.rejects(
    resolveMarketPluginSource(lookup('demo@1.0.0+build.2'), {
      transport: catalog([release('1.0.0+build.1')]),
    }),
    /指定版本/,
  );
});

test('分页遍历全部公开条目后选择，不在第一页过早提交', async () => {
  const seen = [];
  const result = await resolveMarketPluginSource(lookup(), {
    transport: async (url, init) => {
      seen.push(url.href);
      assert.equal(url.searchParams.get('kind'), 'plugin');
      assert.equal(url.searchParams.get('limit'), '100');
      assert.equal(init.method, 'GET');
      const offset = Number(url.searchParams.get('offset'));
      return response(
        offset === 0
          ? page(
              [release(), ...Array.from({ length: 99 }, (_, index) => ({ id: `other-${index}` }))],
              { total: 101 },
            )
          : page([release('2.0.0', nextRevision)], { total: 101, offset }),
      );
    },
  });
  assert.equal(seen.length, 2);
  assert.equal(result.version, '2.0.0');
  assert.equal(new URL(seen[1]).searchParams.get('offset'), '100');
});

test('跨页同ID同版本不同摘要拒绝，同摘要重复允许', async () => {
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      transport: async (url) => {
        const offset = Number(url.searchParams.get('offset'));
        return response(
          offset === 0
            ? page(
                [
                  release(),
                  ...Array.from({ length: 99 }, (_, index) => ({ id: `other-${index}` })),
                ],
                { total: 101 },
              )
            : page([release('1.0.0', nextRevision)], { total: 101, offset }),
        );
      },
    }),
    /不同清单摘要/,
  );
  const result = await resolveMarketPluginSource(lookup(), {
    transport: catalog([release(), release()]),
  });
  assert.equal(result.version, '1.0.0');
});

for (const [name, entries, message] of [
  ['空目录', [], /未找到/],
  ['ID只能精确匹配', [release('1.0.0', revision, { id: 'demo-extra' })], /未找到/],
  ['仅预发布', [release('2.0.0-rc.1')], /正式发布/],
  [
    '不使用普通TGZ记录',
    [release('9.0.0', revision, { details: { package_name: 'demo' } })],
    /正式发布/,
  ],
  [
    '不猜测旧release_format标记',
    [release('9.0.0', revision, { details: { release_format: 1 } })],
    /正式发布/,
  ],
  [
    '格式不兼容',
    [release('1.0.0', revision, { details: { release_format_version: 3, host_api_version: 2 } })],
    /不兼容/,
  ],
  [
    '宿主API不兼容',
    [release('1.0.0', revision, { details: { release_format_version: 2, host_api_version: 1 } })],
    /不兼容/,
  ],
  [
    '宿主API缺失',
    [release('1.0.0', revision, { details: { release_format_version: 2 } })],
    /不兼容/,
  ],
  ['无摘要', [release('1.0.0', undefined, { resource_id: undefined })], /摘要/],
  ['非法摘要', [release('1.0.0', 'bad-digest')], /摘要/],
  ['无版本', [release('1.0.0', revision, { version: undefined })], /版本/],
  ['非语义版本', [release('test_0,1,0')], /版本/],
  ['无元数据版本', [release('1.0.0', revision, { metadata_version: undefined })], /元数据版本/],
  ['非法公开状态', [release('1.0.0', revision, { visibility: 'unknown' })], /公开状态/],
  ['空条目', [null], /不完整/],
  ['条目缺少ID', [{}], /不完整/],
]) {
  test(`市场解析拒绝${name}，不提交安装`, async () => {
    const requests = [];
    const transport = async (url, init) => {
      requests.push({ url: url.href, method: init.method });
      return response(page(entries));
    };
    await assert.rejects(async () => {
      const selected = await resolveMarketPluginSource(lookup(), { transport });
      await installPluginRelease({ apiUrl: 'http://host.test', source: selected }, { transport });
    }, message);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'GET');
    assert.equal(new URL(requests[0].url).pathname, '/api/v1/catalog');
  });
}

test('目录HTTP失败、坏JSON和网络异常只给中文错误，不回显服务载荷', async () => {
  const secret = '响应中的敏感测试内容';
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      transport: async () => new Response(secret, { status: 503 }),
    }),
    (error) => /HTTP 503/.test(error.message) && !error.message.includes(secret),
  );
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      transport: async () => new Response(secret),
    }),
    (error) => /无效 JSON/.test(error.message) && !error.message.includes(secret),
  );
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      transport: async () => {
        throw new Error(secret);
      },
    }),
    (error) => /无法连接插件市场/.test(error.message) && !error.message.includes(secret),
  );
});

test('1MiB限制同时约束声明长度和流式实际字节，超限取消读取', async () => {
  let cancelled = 0;
  for (const declared of [false, true]) {
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024 + 1));
      },
      cancel() {
        cancelled++;
      },
    });
    await assert.rejects(
      resolveMarketPluginSource(lookup(), {
        transport: async () =>
          new Response(stream, {
            headers: declared ? { 'content-length': String(1024 * 1024 + 1) } : {},
          }),
      }),
      /超过1MiB/,
    );
  }
  assert.equal(cancelled, 2);
});

test('响应流中断给中文错误', async () => {
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      transport: async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error('不回显流异常原文'));
            },
          }),
        ),
    }),
    /响应读取失败/,
  );
});

test('分页必须有准确total、limit、offset及完整条目，不能用部分目录安装', async () => {
  for (const value of [
    {},
    { data: page([release()]) },
    page([release()], { total: -1 }),
    page([release()], { total: 2 }),
    page([release()], { offset: 1 }),
    page([release()], { limit: 99 }),
    page([release()], { total: '1' }),
    page(Array.from({ length: 101 }, () => release())),
  ]) {
    await assert.rejects(
      resolveMarketPluginSource(lookup(), {
        transport: async () => response(value),
      }),
      /分页/,
    );
  }
});

test('目录超过分页上限时立即失败，即使第一页有候选也不返回', async () => {
  let count = 0;
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      maxPages: 1,
      transport: async () => {
        count++;
        return response(page([release()], { total: 101 }));
      },
    }),
    /分页上限/,
  );
  assert.equal(count, 1);
  await assert.rejects(resolveMarketPluginSource(lookup(), { maxPages: 101 }), /分页上限/);
});

test('目录在翻页期间变化时拒绝候选', async () => {
  let count = 0;
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      transport: async () => {
        count++;
        return response(
          count === 1
            ? page(
                Array.from({ length: 100 }, () => release()),
                { total: 101 },
              )
            : page([release('2.0.0')], { total: 102, offset: 100 }),
        );
      },
    }),
    /查询期间发生变化/,
  );
  assert.equal(count, 2);
});

test('市场查询取消支持发出请求前和翻页中，停止后续请求', async () => {
  const before = new AbortController();
  before.abort();
  let count = 0;
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      signal: before.signal,
      transport: async () => {
        count++;
        return response(page([]));
      },
    }),
    /已取消/,
  );
  assert.equal(count, 0);
  const between = new AbortController();
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      signal: between.signal,
      transport: async () => {
        count++;
        between.abort();
        return response(
          page(
            Array.from({ length: 100 }, () => release()),
            { total: 101 },
          ),
        );
      },
    }),
    /已取消/,
  );
  assert.equal(count, 1);
});

test('总预算覆盖全部分页和不响应的网络请求', async () => {
  let count = 0;
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      timeoutMs: 25,
      transport: async () => {
        count++;
        if (count === 1)
          return response(
            page(
              Array.from({ length: 100 }, () => release()),
              { total: 101 },
            ),
          );
        return new Promise(() => {});
      },
    }),
    /超过总期限/,
  );
  assert.equal(count, 2);
});

test('总预算覆盖响应体等待并取消流', async () => {
  let cancelled = false;
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      timeoutMs: 25,
      transport: async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(Buffer.from('{'));
            },
            cancel() {
              cancelled = true;
            },
          }),
        ),
    }),
    /超过总期限/,
  );
  assert.equal(cancelled, true);
});

test('取消已发出的市场查询时立即结束，连接异常不透传', async () => {
  const controller = new AbortController();
  let started;
  const requested = new Promise((resolve) => {
    started = resolve;
  });
  const pending = resolveMarketPluginSource(lookup(), {
    signal: controller.signal,
    transport: async (url, init) => {
      started();
      return new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('不回显网络取消原文')), {
          once: true,
        });
      });
    },
  });
  await requested;
  controller.abort();
  await assert.rejects(pending, /已取消，未提交安装/);
});

test('取消响应体等待时回收读取，不等待流自然结束', async () => {
  const controller = new AbortController();
  let started;
  const reading = new Promise((resolve) => {
    started = resolve;
  });
  let cancelled = false;
  const pending = resolveMarketPluginSource(lookup(), {
    signal: controller.signal,
    transport: async () =>
      new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(Buffer.from('{'));
          },
          pull() {
            started();
          },
          cancel() {
            cancelled = true;
          },
        }),
      ),
  });
  await reading;
  controller.abort();
  await assert.rejects(pending, /已取消，未提交安装/);
  assert.equal(cancelled, true);
});

test('市场请求不带宿主令牌、Cookie或凭据，禁止自动跟随重定向', async () => {
  await resolveMarketPluginSource(lookup(), {
    environment: { APK_API_TOKEN: '仅供宿主的测试令牌' },
    transport: async (url, init) => {
      assert.equal(url.origin, market);
      assert.deepEqual(init.headers, { accept: 'application/json' });
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal instanceof AbortSignal);
      return response(page([release()]));
    },
  });
  await assert.rejects(
    resolveMarketPluginSource(lookup(), {
      transport: async () =>
        new Response(null, { status: 302, headers: { location: 'https://other.test' } }),
    }),
    /HTTP 302/,
  );
});

test('拒绝带凭据、查询或片段及非HTTP市场，参数冲突均不发请求', async () => {
  let count = 0;
  const transport = async () => {
    count++;
    return response(page([release()]));
  };
  for (const marketplaceUrl of [
    'file:///market',
    'ftp://market.test',
    'https://user:password@market.test',
    'https://market.test/?token=secret',
    'https://market.test/#token',
    'invalid',
  ]) {
    assert.throws(
      () => options(['plugin', 'install', 'demo', '--marketplace-url', marketplaceUrl]),
      /市场地址/,
    );
    await assert.rejects(
      resolveMarketPluginSource(lookup('demo', { marketplaceUrl }), { transport }),
      /市场地址/,
    );
  }
  for (const input of [
    lookup('demo', { releaseId: 'demo' }),
    lookup('demo', { updateId: 'other' }),
    lookup('offline.zip'),
    lookup('https://market.test/release.json'),
  ])
    await assert.rejects(resolveMarketPluginSource(input, { transport }), /混用|不一致/);
  assert.equal(count, 0);
});

test('解析模块环境回退与子路径市场只构造本市场资源URL', async () => {
  for (const [input, env, base] of [
    [{ source: 'demo' }, { DEVICEFORGE_MARKETPLACE_URL: `${market}/team/` }, `${market}/team`],
    [{ source: 'demo' }, {}, DEFAULT_MARKETPLACE_URL],
    [lookup('demo'), { DEVICEFORGE_MARKETPLACE_URL: 'invalid' }, market],
  ]) {
    const selected = await resolveMarketPluginSource(input, {
      environment: env,
      transport: async (url) => {
        assert.equal(url.href.split('?')[0], `${base}/api/v1/catalog`);
        return response(
          page([
            release('1.0.0', revision, {
              source_url: 'https://other.test/ignored',
              manifest_url: 'https://other.test/ignored',
            }),
          ]),
        );
      },
    });
    assert.equal(selected.source_url, `${base}/api/v1/resources/${revision}`);
  }
});

test('解析结果交给原安装器，市场无令牌而宿主带令牌并等待原Job', async () => {
  for (const update of [false, true]) {
    const calls = [];
    const args = update
      ? ['plugin', 'update', 'demo', 'demo@1.1.0', '--expected-revision', revision]
      : ['plugin', 'install', 'demo@latest'];
    const parsed = options([
      ...args,
      '--marketplace-url',
      market,
      '--api-url',
      'http://host.test:7030',
    ]);
    const token = 'test-host-token';
    const logId = 'test-log-id';
    const transport = async (url, init) => {
      calls.push({ method: init.method ?? 'GET', path: url.pathname, host: url.host });
      if (url.origin === market) {
        assert.equal(init.headers.authorization, undefined);
        return response(page([release('1.1.0', nextRevision)]));
      }
      assert.equal(url.origin, 'http://host.test:7030');
      assert.equal(init.headers.authorization, `Bearer ${token}`);
      const submitted = init.method === 'POST' || init.method === 'PUT';
      if (submitted) {
        assert.equal(init.method, update ? 'PUT' : 'POST');
        assert.deepEqual(JSON.parse(init.body), {
          source: {
            kind: 'market',
            source_url: `${market}/api/v1/resources/${nextRevision}`,
            release_id: 'demo',
            version: '1.1.0',
            manifest_sha256: nextRevision,
          },
          expected_revision: update ? revision : null,
        });
      }
      return Response.json(
        {
          log_id: logId,
          data: {
            id: 'job-1',
            operation: update ? 'installation.update' : 'installation.install',
            status: submitted ? 'queued' : 'succeeded',
          },
        },
        { status: submitted ? 202 : 200, headers: { 'x-deviceforge-log-id': logId } },
      );
    };
    const context = { environment: { APK_API_TOKEN: token }, transport, pollIntervalMs: 1 };
    const source = await resolveMarketPluginSource(parsed, context);
    const result = await installPluginRelease({ ...parsed, source }, context);
    assert.equal(result.job.status, 'succeeded');
    assert.equal(result.logId, logId);
    assert.deepEqual(
      calls.map((entry) => entry.method),
      ['GET', update ? 'PUT' : 'POST', 'GET'],
    );
    assert.equal(
      calls[1].path,
      update ? '/api/v2/plugin-installations/demo' : '/api/v2/plugin-installations',
    );
    assert.equal(calls[2].path, '/api/v2/jobs/job-1');
  }
});
