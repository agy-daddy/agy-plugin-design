// 10-locale dictionary for Agy Design Studio Host Shell (Open Artifacts integration)

export const SHELL_SUPPORTED_LOCALES = [
  'zh-CN',
  'zh-TW',
  'ja',
  'ko',
  'es',
  'pt',
  'fr',
  'ru',
  'it',
  'en'
];

export function normalizeShellLocale(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s) return 'zh-CN';
  if (s === 'zh-tw' || s === 'zh-hk' || s === 'zh-mo' || s === 'zh-hant') return 'zh-TW';
  if (s.startsWith('zh')) return 'zh-CN';
  if (s.startsWith('ja')) return 'ja';
  if (s.startsWith('ko')) return 'ko';
  if (s.startsWith('es')) return 'es';
  if (s.startsWith('pt')) return 'pt';
  if (s.startsWith('fr')) return 'fr';
  if (s.startsWith('ru')) return 'ru';
  if (s.startsWith('it')) return 'it';
  if (s.startsWith('en')) return 'en';
  return 'en';
}

const BASE_EN = {
  title: 'Agy Design Studio',
  poweredBy: 'Powered by Open Artifacts',
  setupHeading: 'Initialize Open Artifacts Runtime',
  setupDesc: 'Download the verified Open Artifacts runtime once to unlock all 9 artifact types, brand design systems, templates, live comments, and exports.',
  installBtn: 'Install & Start Runtime',
  installingBtn: 'Installing...',
  connectingBtn: 'Starting Open Artifacts...',
  retryBtn: 'Retry',
  offlineToggle: 'Offline .tgz install',
  offlinePlaceholder: 'Local path to @openartifactsai-cli-{version}.tgz',
  offlineImportBtn: 'Import .tgz',
  offlineImportingBtn: 'Importing...',
  statusIdle: 'Runtime v{version} not installed yet',
  statusDownloading: 'Downloading Open Artifacts v{version} ({pct}%) · {source}',
  statusExtracting: 'Verifying SHA-512 & extracting runtime...',
  statusConnecting: 'Connecting to Open Artifacts daemon...',
  statusError: 'Setup failed: {error}',
  legacyBanner: '{count} legacy .design/ project(s) found in this workspace',
  legacyOpen: 'Open',
  openLibrary: 'Library',
  openTemplates: 'Templates',
  openExternal: 'Open in Browser',
  promptSent: 'Sent to Antigravity composer',
  types: {
    slides: 'Slides',
    design: 'Design',
    'design-system': 'Design System',
    whiteboard: 'Whiteboard',
    sheets: 'Sheets',
    data: 'Data',
    docs: 'Docs',
    motion: 'Motion',
    page: 'Page'
  }
};

export const SHELL_LOCALES = {
  en: BASE_EN,
  'zh-CN': {
    title: 'Agy Design Studio',
    poweredBy: '由 Open Artifacts 驱动',
    setupHeading: '初始化 Open Artifacts 运行时',
    setupDesc: '首次按需下载经 SHA-512 校验的 Open Artifacts 运行时，即可解锁全部 9 类作品、品牌设计系统、模板市场、评论标注与多格式导出。',
    installBtn: '一键安装并启动运行时',
    installingBtn: '安装中...',
    connectingBtn: '正在启动 Open Artifacts...',
    retryBtn: '重试',
    offlineToggle: '离线 .tgz 导入',
    offlinePlaceholder: '输入本地 @openartifactsai-cli-{version}.tgz 文件路径',
    offlineImportBtn: '导入离线包',
    offlineImportingBtn: '校验并解压中...',
    statusIdle: '尚未安装运行时 v{version}',
    statusDownloading: '正在下载 Open Artifacts v{version}（{pct}%）· {source}',
    statusExtracting: '正在校验 SHA-512 并解压运行时...',
    statusConnecting: '正在连接 Open Artifacts 本地服务...',
    statusError: '初始化失败：{error}',
    legacyBanner: '当前工作区检测到 {count} 个旧版 .design/ 作品',
    legacyOpen: '打开',
    openLibrary: '作品库',
    openTemplates: '模板',
    openExternal: '外置浏览器打开',
    promptSent: '已发送到 Antigravity 输入框',
    types: {
      slides: '幻灯片',
      design: '设计画布',
      'design-system': '设计系统',
      whiteboard: '白板',
      sheets: '电子表格',
      data: '数据看板',
      docs: '协作文档',
      motion: '短动画',
      page: '自由页面'
    }
  },
  'zh-TW': {
    ...BASE_EN,
    poweredBy: '由 Open Artifacts 驅動',
    setupHeading: '初始化 Open Artifacts 執行階段',
    setupDesc: '首次按需下載經 SHA-512 驗證的 Open Artifacts 執行階段，即可使用全部 9 類作品、設計系統、範本與評論匯出。',
    installBtn: '一鍵安裝並啟動',
    installingBtn: '安裝中...',
    connectingBtn: '正在啟動 Open Artifacts...',
    retryBtn: '重試',
    offlineToggle: '離線 .tgz 匯入',
    offlinePlaceholder: '輸入本機 @openartifactsai-cli-{version}.tgz 路徑',
    offlineImportBtn: '匯入離線套件',
    offlineImportingBtn: '驗證並解壓中...',
    statusIdle: '尚未安裝執行階段 v{version}',
    statusDownloading: '正在下載 Open Artifacts v{version}（{pct}%）· {source}',
    statusExtracting: '正在驗證 SHA-512 並解壓...',
    statusConnecting: '正在連線 Open Artifacts 本機服務...',
    statusError: '初始化失敗：{error}',
    legacyBanner: '目前工作區偵測到 {count} 個舊版 .design/ 作品',
    legacyOpen: '開啟',
    openLibrary: '作品庫',
    openTemplates: '範本',
    openExternal: '外部瀏覽器開啟',
    promptSent: '已傳送到 Antigravity 輸入框',
    types: {
      slides: '投影片',
      design: '設計畫布',
      'design-system': '設計系統',
      whiteboard: '白板',
      sheets: '試算表',
      data: '資料看板',
      docs: '協作文件',
      motion: '短動畫',
      page: '自由頁面'
    }
  },
  ja: {
    ...BASE_EN,
    poweredBy: 'Open Artifacts 搭載',
    setupHeading: 'Open Artifacts ランタイムを初期化',
    setupDesc: 'SHA-512 検証済みの Open Artifacts ランタイムを一度ダウンロードすると、全 9 種類の作品・デザインシステム・テンプレート・コメント機能が利用できます。',
    installBtn: 'ランタイムをインストールして起動',
    installingBtn: 'インストール中...',
    connectingBtn: 'Open Artifacts を起動中...',
    retryBtn: '再試行',
    offlineToggle: 'オフライン .tgz インポート',
    offlineImportBtn: '.tgz をインポート',
    statusIdle: 'ランタイム v{version} 未インストール',
    statusDownloading: 'Open Artifacts v{version} をダウンロード中 ({pct}%) · {source}',
    statusExtracting: 'SHA-512 を検証して展開中...',
    statusConnecting: 'Open Artifacts デーモンに接続中...',
    statusError: '初期化エラー: {error}',
    legacyBanner: 'このワークスペースに {count} 件の旧 .design/ 作品があります',
    legacyOpen: '開く',
    openLibrary: 'ライブラリ',
    openTemplates: 'テンプレート',
    openExternal: 'ブラウザで開く',
    promptSent: 'Antigravity に送信しました',
    types: {
      slides: 'スライド',
      design: 'デザイン',
      'design-system': 'デザインシステム',
      whiteboard: 'ホワイトボード',
      sheets: 'スプレッドシート',
      data: 'データ',
      docs: 'ドキュメント',
      motion: 'モーション',
      page: 'ページ'
    }
  },
  ko: {
    ...BASE_EN,
    poweredBy: 'Open Artifacts 기반',
    setupHeading: 'Open Artifacts 런타임 초기화',
    setupDesc: 'SHA-512로 검증된 Open Artifacts 런타임을 한 번 다운로드하면 9가지 아티팩트 유형, 디자인 시스템, 템플릿, 댓글 기능을 모두 사용할 수 있습니다.',
    installBtn: '런타임 설치 및 시작',
    installingBtn: '설치 중...',
    connectingBtn: 'Open Artifacts 시작 중...',
    retryBtn: '다시 시도',
    offlineToggle: '오프라인 .tgz 가져오기',
    offlineImportBtn: '.tgz 가져오기',
    statusIdle: '런타임 v{version} 미설치',
    statusDownloading: 'Open Artifacts v{version} 다운로드 중 ({pct}%) · {source}',
    statusExtracting: 'SHA-512 검증 및 압축 해제 중...',
    statusConnecting: 'Open Artifacts 데몬에 연결 중...',
    statusError: '초기화 실패: {error}',
    legacyBanner: '이 워크스페이스에서 기존 .design/ 프로젝트 {count}개를 찾았습니다',
    legacyOpen: '열기',
    openLibrary: '라이브러리',
    openTemplates: '템플릿',
    openExternal: '브라우저에서 열기',
    promptSent: 'Antigravity 입력창으로 전송됨',
    types: {
      slides: '슬라이드',
      design: '디자인',
      'design-system': '디자인 시스템',
      whiteboard: '화이트보드',
      sheets: '시트',
      data: '데이터',
      docs: '문서',
      motion: '모션',
      page: '페이지'
    }
  },
  es: {
    ...BASE_EN,
    poweredBy: 'Impulsado por Open Artifacts',
    setupHeading: 'Inicializar runtime de Open Artifacts',
    installBtn: 'Instalar e iniciar runtime',
    retryBtn: 'Reintentar',
    offlineToggle: 'Importación offline .tgz',
    openLibrary: 'Biblioteca',
    openTemplates: 'Plantillas',
    openExternal: 'Abrir en navegador'
  },
  pt: {
    ...BASE_EN,
    poweredBy: 'Desenvolvido com Open Artifacts',
    setupHeading: 'Inicializar runtime Open Artifacts',
    installBtn: 'Instalar e iniciar runtime',
    retryBtn: 'Tentar novamente',
    offlineToggle: 'Importar .tgz offline',
    openLibrary: 'Biblioteca',
    openTemplates: 'Modelos',
    openExternal: 'Abrir no navegador'
  },
  fr: {
    ...BASE_EN,
    poweredBy: 'Propulsé par Open Artifacts',
    setupHeading: 'Initialiser le runtime Open Artifacts',
    installBtn: 'Installer et démarrer',
    retryBtn: 'Réessayer',
    offlineToggle: 'Import hors ligne .tgz',
    openLibrary: 'Bibliothèque',
    openTemplates: 'Modèles',
    openExternal: 'Ouvrir dans le navigateur'
  },
  ru: {
    ...BASE_EN,
    poweredBy: 'На базе Open Artifacts',
    setupHeading: 'Инициализация среды Open Artifacts',
    installBtn: 'Установить и запустить',
    retryBtn: 'Повторить',
    offlineToggle: 'Офлайн-импорт .tgz',
    openLibrary: 'Библиотека',
    openTemplates: 'Шаблоны',
    openExternal: 'Открыть в браузере'
  },
  it: {
    ...BASE_EN,
    poweredBy: 'Basato su Open Artifacts',
    setupHeading: 'Inizializza runtime Open Artifacts',
    installBtn: 'Installa e avvia runtime',
    retryBtn: 'Riprova',
    offlineToggle: 'Importazione offline .tgz',
    openLibrary: 'Libreria',
    openTemplates: 'Modelli',
    openExternal: 'Apri nel browser'
  }
};

export function getShellDict(locale) {
  const norm = normalizeShellLocale(locale);
  return SHELL_LOCALES[norm] || BASE_EN;
}
