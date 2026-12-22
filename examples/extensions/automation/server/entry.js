// @ts-check
export {};
const LIMIT = 128 * 1024;
async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > LIMIT) throw new Error('request too large');
    chunks.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (request?.protocol_version !== 1 || typeof request.request_id !== 'string' ||
      request.request_id.length < 1 || request.request_id.length > 128) throw new Error('invalid request identity');
  return request;
}
const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  const request = await readRequest();
  /** @type {any} */
  const response = { protocol_version: 1, request_id: request.request_id };
  try {
    const input = request.input;
    if (request.operation !== 'run_flow' || !input || typeof input !== 'object' || Array.isArray(input) ||
        !Number.isInteger(input.steps) || input.steps < 1 || input.steps > 5 ||
        !Number.isInteger(input.delay_ms) || input.delay_ms < 0 || input.delay_ms > 500 ||
        typeof input.label !== 'string' || input.label.length < 1 || input.label.length > 40) {
      throw new Error('invalid flow input');
    }
    const steps = [];
    for (let index = 0; index < input.steps; index++) {
      if (input.delay_ms) await sleep(input.delay_ms);
      steps.push({ index: index + 1, action: 'simulated-step', ok: true });
    }
    response.result = { ok: true, label: input.label, steps, simulated: true };
  } catch { response.error = '操作或输入不符合自动化扩展示例契约'; }
  process.stdout.write(`${JSON.stringify(response)}\n`);
} catch {
  process.stderr.write('自动化扩展示例请求解析失败\n');
  process.exitCode = 1;
}
