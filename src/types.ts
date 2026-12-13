export type TabId =
  | "overview"
  | "apps"
  | "games"
  | "files"
  | "skills"
  | "tweaks"
  | "updater"
  | "settings";

export interface DiskInfo {
  drive: string;
  label: string;
  totalGb: number;
  freeGb: number;
}

export interface GpuInfo {
  name: string;
  vendor: string;
  driverVersion: string;
  vramGb: number;
}

export interface PeripheralMatch {
  brand: string;
  deviceName: string;
  category: string;
}

export interface DriverRecommendation {
  id: string;
  name: string;
  reason: string;
  category: string;
  sourceType: "winget" | "github" | "direct" | "url_page";
  wingetId?: string | null;
  githubRepo?: string | null;
  assetPattern?: string | null;
  url?: string | null;
}

export interface HardwareInfo {
  hostname: string;
  osName: string;
  osBuild: string;
  cpuName: string;
  cpuVendor: string;
  cpuCores: number;
  cpuThreads: number;
  ramTotalGb: number;
  motherboardVendor: string;
  motherboardModel: string;
  gpus: GpuInfo[];
  disks: DiskInfo[];
  peripherals: PeripheralMatch[];
  recommendations: DriverRecommendation[];
  isAdmin: boolean;
}

export interface AppItem {
  id: string;
  name: string;
  description: string;
  category: string;
  sourceType: "winget" | "github" | "direct" | "url_page";
  wingetId?: string | null;
  githubRepo?: string | null;
  assetPattern?: string | null;
  directUrl?: string | null;
  targetDir?: string | null;
  tags: string[];
  hardwareMatch?: string | null;
}

export interface GameModAction {
  id: string;
  name: string;
  description: string;
  actionType: "github_zip" | "github_file" | "direct_zip" | "direct_file" | "write_file";
  githubRepo?: string | null;
  assetPattern?: string | null;
  url?: string | null;
  relativeTargetPath: string;
  fileContent?: string | null;
  fileName?: string | null;
}

export interface GameSnippet {
  id: string;
  label: string;
  code: string;
  hint?: string | null;
}

export interface GameChecklistStep {
  id: string;
  text: string;
  done: boolean;
}

export interface GameLink {
  id: string;
  label: string;
  url: string;
}

export interface GameGuide {
  id: string;
  name: string;
  iconEmoji: string;
  accent: "sky" | "amber" | "emerald" | "violet" | "rose";
  mode: "hybrid" | "auto" | "manual";
  gameFolder: string;
  configFolder?: string | null;
  summary: string;
  autoActions: GameModAction[];
  snippets: GameSnippet[];
  checklist: GameChecklistStep[];
  links: GameLink[];
}

export interface CustomFileTask {
  id: string;
  name: string;
  category: "Addons de Apps" | "Dotfiles" | "Ferramentas Portáteis" | "Fontes & Visual" | "Scripts";
  description: string;
  actionType: "github_zip" | "direct_zip" | "direct_file" | "write_file";
  githubRepo?: string | null;
  assetPattern?: string | null;
  url?: string | null;
  targetDir: string;
  fileName?: string | null;
  fileContent?: string | null;
}

export interface UserProfile {
  version: number;
  remoteSyncUrl?: string | null;
  customInstallDir?: string | null;
  onboardingDone?: boolean;
  apps: AppItem[];
  games: GameGuide[];
  customFiles: CustomFileTask[];
  appliedTweaks: string[];
}

export interface WingetUpgradeItem {
  name: string;
  id: string;
  currentVersion: string;
  availableVersion: string;
  source: string;
}

export interface PortablePaths {
  exeDir: string;
  dataDir: string;
  downloadsDir: string;
  backupsDir: string;
  profilePath: string;
  isPortableNextToExe: boolean;
}

export interface TaskLogEvent {
  timestamp: string;
  level: "info" | "success" | "warn" | "error";
  source: string;
  message: string;
}

export interface TaskResult {
  ok: boolean;
  message: string;
  detail?: string | null;
}

export interface FivemGraphicsStatus {
  settingsPath: string;
  citizenfxDir: string;
  exists: boolean;
  activePreset: "ultra" | "low" | "custom" | "missing";
  currentXmlGpu?: string | null;
}

export interface ValorantDisplayStatus {
  primaryDevice: string;
  currentWidth: number;
  currentHeight: number;
  currentHz: number;
  has1568Mode: boolean;
  mode1568Hz: number;
  has1024Mode: boolean;
  mode1024Hz: number;
  has1100Mode: boolean;
  mode1100Hz: number;
  isFullscreenScaling: boolean;
  nvidiaDriverReady: boolean;
}

export interface FivemPluginStatus {
  installed: boolean;
  source: "plugin" | "embedded" | "none" | string;
  path: string;
  pluginsDir: string;
  sizeMb: number;
  entryCount: number;
}

export interface PluginDownloadProgress {
  pluginId: string;
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: string;
}

export interface SelfUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  downloadUrl?: string | null;
  assetSizeMb: number;
  notes: string;
  statusMessage: string;
  checkedOk: boolean;
  usedGhCli: boolean;
}

export interface SelfUpdateProgress {
  percent: number;
  downloadedMb: number;
  totalMb: number;
  stage: string;
}

export interface MouseBatteryInfo {
  deviceName: string;
  brand: string;
  percent: number;
  charging: boolean;
  connected: boolean;
  connection: string;
}

export interface PeripheralBatteries {
  mouse: MouseBatteryInfo | null;
  headset: MouseBatteryInfo | null;
  controller: MouseBatteryInfo | null;
}

export interface LivePerfSnapshot {
  cpuPercent: number;
  cpuFreqMhz?: number | null;
  cpuMaxMhz?: number | null;
  cpuTempC?: number | null;
  uptimeSecs: number;
  processCount: number;
  threadCount: number;
  ramPercent: number;
  ramUsedMb: number;
  ramTotalMb: number;
  ramAvailableMb: number;
  ramCommitUsedMb: number;
  ramCommitLimitMb: number;
  ramCacheMb: number;
  gpuPercent?: number | null;
  vramUsedMb?: number | null;
  vramTotalMb?: number | null;
  gpuTempC?: number | null;
  gpuFanRpm?: number | null;
  gpuCoreMhz?: number | null;
  gpuMemMhz?: number | null;
}

export interface RamCleanResult {
  ok: boolean;
  beforePercent: number;
  afterPercent: number;
  beforeUsedMb: number;
  afterUsedMb: number;
  freedMb: number;
  availableMb: number;
  tempFreedMb: number;
  message: string;
}

export interface StartupItem {
  id: string;
  name: string;
  rawName: string;
  command: string;
  scope: string;
  scopeLabel: string;
  enabled: boolean;
  isSystem: boolean;
}

export interface DnsBenchResult {
  id: string;
  name: string;
  tag: string;
  primary: string;
  secondary: string;
  avgMs?: number | null;
  minMs?: number | null;
  reachable: boolean;
  isFastest: boolean;
}

export interface ActiveDnsInfo {
  adapter: string;
  servers: string[];
}

export interface KsGraphicStatus {
  payloadReady: boolean;
  fivemFound: boolean;
  gtaFound: boolean;
  fivemPluginsDir: string;
  fivemModsDir: string;
  gtaDir: string;
  gtaAudioSfxDir: string;
  gtaAudioSfxFound: boolean;
  iksiInstalledFivem: boolean;
  iksiInstalledGta: boolean;
  iksmInstalledCount: number;
  iksmTotalCount: number;
  soundModInstalled: boolean;
  soundBackupAvailable: boolean;
}

export interface FivemCacheStatus {
  fivemFound: boolean;
  dataDir: string;
  cacheSizeMb: number;
}

export interface ReShadeStatus {
  installed: boolean;
  shadersInstalled: boolean;
  payloadReady: boolean;
  pluginsDir: string;
  iniPath: string;
  defaultPresetsDir: string;
  presetsFolder: string;
  presetPath: string;
  availablePresets: string[];
  keyOverlay: string;
  keyScreenshot: string;
  screenshotPath: string;
}

export interface ReShadeConfig {
  keyOverlay: string;
  keyScreenshot: string;
  screenshotPath: string;
  presetPath: string;
}

export interface KeybindEntry {
  id: string;
  category: "voice" | "aircraft" | string;
  label: string;
  target: "user_xml" | "fivem_cfg" | string;
  inputId: string;
  source: "IOMS_KEYBOARD" | "IOMS_MOUSE_BUTTON" | string;
  key: string;
}

export interface FivemKeybindsStatus {
  fivemUserXmlPath: string;
  fivemUserXmlExists: boolean;
  fivemCfgPath: string;
  fivemCfgExists: boolean;
  gtaProfileXmlPaths: string[];
  backupAvailable: boolean;
  entries: KeybindEntry[];
}

export interface TweakDefinition {
  id: string;
  name: string;
  category: "Desempenho & Jogos" | "Interface" | "Privacidade" | "Debloat";
  risk: "Seguro" | "Avançado";
  needsAdmin: boolean;
  description: string;
  reversible: boolean;
}
