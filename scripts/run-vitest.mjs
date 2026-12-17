import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');

// Windows 下 Git Bash 可能保留小写盘符（d:\...），而 Vite 内部使用大写盘符（D:\...）。
// ESM 按 URL 字符串缓存模块，两种大小写会加载两份 Vitest 运行时，导致
// "Vitest failed to find the current suite"。启动 CLI 前统一盘符大小写即可避免。
const cwd = /^[a-z]:/i.test(projectRoot)
  ? projectRoot[0].toUpperCase() + projectRoot.slice(1)
  : projectRoot;

const vitestEntry = path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const result = spawnSync(process.execPath, [vitestEntry, ...process.argv.slice(2)], {
  cwd,
  stdio: 'inherit',
  windowsHide: true,
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
