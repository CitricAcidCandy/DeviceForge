export async function withPackageProgress(label, run, write = console.error) {
  const started = Date.now();
  const elapsed = () => `${Math.floor((Date.now() - started) / 1000)}秒`;
  const report = (message) => write(`[${new Date().toISOString()}] ${label}：${message}`);
  report('开始');
  const heartbeat = setInterval(() => report(`等待阶段完成，已用时${elapsed()}`), 15000);
  heartbeat.unref();
  try {
    const result = await run();
    report(`完成，用时${elapsed()}`);
    return result;
  } catch (error) {
    report(`失败，用时${elapsed()}`);
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}
