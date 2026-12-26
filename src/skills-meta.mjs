// Agy Design Studio · Open Artifacts 9 类作品元数据与隔离路径解析
// 遵循 Open Artifacts 0.37.x 与 Agy-Daddy 微内核 v2（T1 沙箱）规范
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __metaFilename = fileURLToPath(import.meta.url);
const __defaultPluginRoot = path.dirname(path.dirname(__metaFilename));
export const PLUGIN_ID = 'agy-daddy.design';

function isTestMode() {
  return process.env.AGY_DADDY_TEST_MODE === '1'
    || process.env.NODE_ENV === 'test'
    || Boolean(process.env.NODE_TEST_CONTEXT)
    || (Array.isArray(process.execArgv) && process.execArgv.includes('--test'));
}

export function canAccessFs(targetPath, mode = 'read') {
  if (!targetPath) return false;
  if (!process.permission || typeof process.permission.has !== 'function') return true;
  try {
    const scope = mode === 'write' ? 'fs.write' : 'fs.read';
    return Boolean(process.permission.has(scope, path.resolve(targetPath)));
  } catch {
    return false;
  }
}

export function resolveAgyStateDir(options = {}) {
  if (options.stateDir) return path.resolve(options.stateDir);
  if (process.env.AGY_DADDY_STATE_DIR?.trim()) return path.resolve(process.env.AGY_DADDY_STATE_DIR.trim());
  if (isTestMode()) {
    return path.join(os.tmpdir(), `agy-daddy-test-state-${process.pid}`);
  }
  const home = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  if (platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'AgyDaddy');
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'AgyDaddy');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'agy-daddy');
}

export function resolveAgyPluginsDir(options = {}) {
  if (options.pluginsDir) return path.resolve(options.pluginsDir);
  if (process.env.AGY_DADDY_PLUGINS_DIR?.trim()) return path.resolve(process.env.AGY_DADDY_PLUGINS_DIR.trim());
  if (isTestMode()) {
    return path.join(resolveAgyStateDir(options), 'plugins');
  }
  const home = options.homeDir || os.homedir();
  const platform = options.platform || process.platform;
  if (platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'AgyDaddy', 'plugins');
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'agy-daddy', 'plugins');
}

export function resolveAgyPluginDataDir(pluginId = PLUGIN_ID, options = {}) {
  return path.join(resolveAgyStateDir(options), 'plugins-data', pluginId);
}

// 严格隔离应用数据目录：仅消费 AGY_DESIGN_HOME，禁止读取 ORCA_DESIGN_HOME / DSH_HOME
export function resolveAgyDesignHome(options = {}) {
  const envSet = (options.env || process.env).AGY_DESIGN_HOME?.trim();
  if (envSet) return path.resolve(envSet);
  const dataDir = options.pluginDataDir
    ? path.resolve(options.pluginDataDir)
    : resolveAgyPluginDataDir(PLUGIN_ID, options);
  return path.join(dataDir, 'open-artifacts');
}

// 沙箱安全的 Open Artifacts Home 解析：
// 1. 若显式配置 OPEN_ARTIFACTS_HOME / OPEN_ARTIFACT_HOME 且在当前权限允许范围内，优先使用
// 2. 若默认共享目录 ~/.agents/open-artifacts 在当前进程可读可写（非沙箱或已显式授权），优先复用（0 重复下载）
// 3. 否则（默认 T1 沙箱模式）回落到插件自有数据目录 <pluginDataDir>/open-artifacts（完全位于 T1 授权边界内）
export function resolveOpenArtifactsHome(options = {}) {
  const env = options.env || process.env;
  for (const key of ['OPEN_ARTIFACTS_HOME', 'OPEN_ARTIFACT_HOME']) {
    const raw = env[key]?.trim();
    if (!raw) continue;
    const candidate = path.resolve(raw);
    if (canAccessFs(candidate, 'read') && canAccessFs(candidate, 'write')) {
      return candidate;
    }
  }
  const isolated = resolveAgyDesignHome(options);
  if (options.preferIsolated === true) return isolated;

  const homeDir = options.homeDir || os.homedir();
  const shared = path.join(homeDir, '.agents', 'open-artifacts');
  if (!isTestMode() && canAccessFs(shared, 'read') && canAccessFs(shared, 'write')) {
    return shared;
  }
  return isolated;
}

// 严格隔离焦点状态快照：仅消费 AGY_DESIGN_STATE_FILE，禁止读取 ORCA_STATE_FILE
export function resolveAgyStateFile(options = {}) {
  const envSet = (options.env || process.env).AGY_DESIGN_STATE_FILE?.trim();
  if (envSet) return path.resolve(envSet);
  const dataDir = options.pluginDataDir
    ? path.resolve(options.pluginDataDir)
    : resolveAgyPluginDataDir(PLUGIN_ID, options);
  return path.join(dataDir, 'runtime-state.json');
}

export function computeGalleryBuildId(pluginRoot = __defaultPluginRoot) {
  const hash = crypto.createHash('sha256');
  hash.update(String(pluginRoot));
  for (const rel of [
    'src/gallery-server.mjs',
    'src/gallery-ui.mjs',
    'src/gallery-locales.mjs',
    'src/runtime-manager.mjs',
    'src/open-artifacts-bridge.mjs',
    'src/skills-meta.mjs',
    'src/vendor/harness-kit.mjs',
    'src/vendor/harness-embed.mjs',
    'vendor/runtime-manifest.json'
  ]) {
    try {
      hash.update(fs.readFileSync(path.join(pluginRoot, rel)));
    } catch {}
  }
  return hash.digest('hex').slice(0, 16);
}

export const GALLERY_BUILD_ID = computeGalleryBuildId(__defaultPluginRoot);

export const LEGACY_TYPE_MAP = Object.freeze({
  'claude-slides': 'slides',
  'claude-design': 'design',
  'claude-design-system': 'design-system',
  'claude-dashboard': 'data',
  'claude-motion': 'motion'
});

export function normalizeTypeId(rawId) {
  const key = String(rawId || '').trim().toLowerCase();
  if (!key) return '';
  if (LEGACY_TYPE_MAP[key]) return LEGACY_TYPE_MAP[key];
  return key;
}

export const SKILLS = [
  {
    id: 'slides',
    legacyId: 'claude-slides',
    name: '幻灯片',
    nameEn: 'Slides',
    marker: 'project/deck.json',
    titlePath: ['project/deck.json', 'title'],
    folder: ['project'],
    exports: ['PDF', 'PPTX', 'HTML', 'PNG'],
    prompt: '/open-artifacts slides 帮我做一份幻灯片：',
    about: '可编辑、可演示的幻灯片，支持内嵌活作品与图表，导出 PDF、PPTX、HTML、PNG。'
  },
  {
    id: 'design',
    legacyId: 'claude-design',
    name: '设计画布',
    nameEn: 'Design',
    marker: 'project/canvas.json',
    titlePath: ['project/canvas.json', 'title'],
    folder: ['project'],
    exports: ['PNG', 'JPEG', 'PDF', 'HTML'],
    prompt: '/open-artifacts design 帮我设计：',
    about: '无限画布与多画板（.dc.html），支持交互原型、组件对比与直接修改。'
  },
  {
    id: 'design-system',
    legacyId: 'claude-design-system',
    name: '设计系统',
    nameEn: 'Design System',
    marker: 'project/design-system.json',
    titlePath: ['project/design-system.json', 'title'],
    folder: ['project'],
    exports: ['ZIP'],
    prompt: '/open-artifacts design-system 帮我做一套设计系统，品牌是：',
    about: '可检索品牌手册：多主题 Token、WCAG 对比度校验、字体、组件预览与整本打印，并可跨作品安装复用。'
  },
  {
    id: 'whiteboard',
    legacyId: '',
    name: '白板',
    nameEn: 'Whiteboard',
    marker: 'db/board/meta.json',
    titlePath: ['db/board/meta.json', 'title'],
    folder: ['db'],
    exports: ['PNG', 'GIF', 'MP4'],
    prompt: '/open-artifacts whiteboard 帮我画一张白板图：',
    about: '共享无限白板：便签、图形、连线、手绘、表格与计时器。'
  },
  {
    id: 'sheets',
    legacyId: '',
    name: '电子表格',
    nameEn: 'Sheets',
    marker: 'sheet/sheet.json',
    titlePath: ['sheet/sheet.json', 'title'],
    folder: ['sheet'],
    exports: ['XLSX', 'CSV'],
    prompt: '/open-artifacts sheets 帮我做一个电子表格：',
    about: '内置完整公式引擎的电子表格：多工作表、筛选、条件格式与图表，支持导入 CSV 与导出 XLSX。'
  },
  {
    id: 'data',
    legacyId: 'claude-dashboard',
    name: '数据看板',
    nameEn: 'Data',
    marker: 'db/dash/meta.json',
    titlePath: ['db/dash/meta.json', 'title'],
    folder: ['db', '_blobs', 'src'],
    exports: ['PDF', 'HTML', 'JSON'],
    prompt: '/open-artifacts data 帮我做一个数据看板，数据是：',
    about: '基于上传文件、MCP 查询与计算指标构建实时数据看板与报表，支持数值溯源。'
  },
  {
    id: 'docs',
    legacyId: '',
    name: '协作文档',
    nameEn: 'Docs',
    marker: 'doc/doc.json',
    titlePath: ['doc/doc.json', 'title'],
    folder: ['doc'],
    exports: ['MD', 'DOCX', 'PDF', 'HTML'],
    prompt: '/open-artifacts docs 帮我写一份文档：',
    about: '多标签活文档：图表、修订建议、评论与版本历史，支持导出 Word/PDF/Markdown 及推送微信草稿箱、飞书、Google Docs。'
  },
  {
    id: 'motion',
    legacyId: 'claude-motion',
    name: '短动画',
    nameEn: 'Motion',
    marker: 'db/film/meta.json',
    titlePath: ['db/film/meta.json', 'title'],
    folder: ['db', '_blobs', 'src'],
    exports: ['MP4', 'GIF', 'MOV', 'HTML', 'ZIP'],
    prompt: '/open-artifacts motion 帮我做一段动画，内容是：',
    about: '带配音、字幕、分镜时间轴与帧级评论的短动画，支持多格式导出。'
  },
  {
    id: 'page',
    legacyId: '',
    name: '自由页面',
    nameEn: 'Page',
    marker: 'index.html',
    titlePath: ['.artifact.json', 'title'],
    folder: ['.'],
    exports: ['HTML'],
    prompt: '/open-artifacts page 帮我做一个交互网页/小工具：',
    about: '自由 HTML 互动页面、小工具或讲解页，支持按需声明本地数据、上传与模型能力。'
  }
];

export const SKILL_BY_ID = Object.fromEntries([
  ...SKILLS.map((s) => [s.id, s]),
  ...SKILLS.filter((s) => s.legacyId).map((s) => [s.legacyId, s])
]);

export const TITLES = Object.fromEntries(SKILLS.map((s) => [s.id, s.titlePath]));
export const FOLDER = Object.fromEntries(SKILLS.map((s) => [s.id, s.folder]));
export const ROOT_MARKERS = Object.fromEntries(SKILLS.map((s) => [s.id, [s.marker]]));
export const PROMPTS = Object.fromEntries([
  ...SKILLS.map((s) => [s.id, s.prompt]),
  ...SKILLS.filter((s) => s.legacyId).map((s) => [s.legacyId, s.prompt])
]);

export const EDITOR_FILES = [
  '.artifact-server.json',
  '.artifact-server.log',
  '.sharing.json',
  '.gitignore',
  '.DS_Store',
  'comments.json',
  'history',
  'exports'
];

export const NOT_CONTENT = new Set([
  ...EDITOR_FILES,
  '.sessions.json',
  '.git',
  'node_modules',
  '.orca',
  '.agy-daddy',
  '.agents',
  'dist'
]);

export function detectArtifactTypeInDir(dirPath) {
  if (!dirPath) return '';
  for (const s of SKILLS) {
    if (s.id === 'page') {
      if (fs.existsSync(path.join(dirPath, 'index.html')) && fs.existsSync(path.join(dirPath, '.artifact.json'))) {
        return 'page';
      }
      continue;
    }
    if (fs.existsSync(path.join(dirPath, s.marker))) {
      return s.id;
    }
  }
  return '';
}
