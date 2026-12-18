import type { MarketplaceEntry } from '../../model/index.ts';

export type BuiltinPreviewKind = 'ai' | 'automation' | 'frida' | 'files';
export interface BuiltinPresentation {
  kind: BuiltinPreviewKind;
  headline: string;
  steps: readonly [string, string, string];
  sections: readonly { title: string; body: string }[];
}

// 仅认领宿主随附的精确身份；展示资料不参与能力判断、运行状态或公开清单。
const presentations: Readonly<Record<string, BuiltinPresentation>> = {
  deviceforge_ai: {
    kind: 'ai', headline: '从一轮对话，接到持续的工作',
    steps: ['选择 SDK 或 CLI', '输入问题并查看回答', '保留会话，继续追问'],
    sections: [
      { title: '对话与会话', body: '选择 SDK 或 CLI 后开始一轮对话；实时回答与线程续聊属于当前会话，切换目标时保留各自的草稿。' },
      { title: '从哪里开始', body: '在 AI 助手工作区选择提供者与项目，再输入问题。普通任务、实时会话和原始结果使用各自的入口。' },
    ],
  },
  deviceforge_automation: {
    kind: 'automation', headline: '把重复输入，组织成可回放的步骤',
    steps: ['选择设备或桌面动作', '编排步骤或录制输入', '检查目标后回放'],
    sections: [
      { title: '编排设备步骤', body: '选择完整设备引用与已有操作，将输入按顺序编排。步骤草稿在切换视图后保留。' },
      { title: '录制与回放', body: '桌面操作和输入录制使用独立视图；真实鼠标与回放需要确认。派发回执不代替界面效果确认。' },
    ],
  },
  deviceforge_frida: {
    kind: 'frida', headline: '从目标进程，进入脚本调试',
    steps: ['检查服务器与目标', '选择进程并准备脚本', '查看脚本输出'],
    sections: [
      { title: '先确认目标', body: '在 Frida 工作区读取当前公开操作目录，检查服务器状态并选择进程；打开市场预览不会连接设备。' },
      { title: '脚本与输出相邻', body: '在目标进程的上下文中准备脚本并查看输出。停止页面等待不代表后台任务已取消，已有结果沿原任务核对。' },
    ],
  },
  deviceforge_files: {
    kind: 'files', headline: '从文件目录，找到需要的原始产物',
    steps: ['查询文件与元数据', '展开 ZIP 分页目录', '选择并下载原字节'],
    sections: [
      { title: '目录与压缩包', body: '上传文件或按标识查询元数据；ZIP 内容按页展开，不把整个压缩包伪装成一次已完成的读取。' },
      { title: '拿到原始产物', body: '选择条目后下载原字节。删除需要确认；上传或删除结果未知时先重新查询，不自动重放。' },
    ],
  },
};

export function presentationFor(entry: MarketplaceEntry): BuiltinPresentation | undefined {
  return entry.details['bundled'] === true && Object.hasOwn(presentations, entry.id) ? presentations[entry.id] : undefined;
}
