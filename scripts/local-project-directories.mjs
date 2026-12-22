// 发行目录和源码摘要都应跳过本机的开发工具数据。
export const localProjectDirectories = ['.codegraph', '.vscode', '.workbuddy'];

// npm 用否定模式排除目录，手动构包时在递归入口完成同样的过滤。
export const localProjectExclusions = localProjectDirectories.map((name) => `!**/${name}/**`);
