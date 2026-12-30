import {
  BatteryCharging,
  BatteryLow,
  Bell,
  Check,
  Copy,
  Database,
  Download,
  FolderOpen,
  Gamepad2,
  Headphones,
  LayoutList,
  Mouse,
  Package,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  BATTERY_ALERT_MAX,
  BATTERY_ALERT_MIN,
  type PeripheralKind,
} from "../lib/batteryAlerts";
import {
  downloadFivemCitizenPack,
  getFivemCitizensStatus,
  getFivemPluginStatus,
  importFivemPluginDialog,
  installFivemPlugin,
  openFolder,
  removeFivemCitizenCache,
  sendWindowsNotification,
  subscribeFivemCitizenProgress,
  subscribePluginDownloadProgress,
  uninstallFivemPlugin,
} from "../lib/tauriBridge";
import type {
  BatteryAlertSettings,
  FivemCitizenProgress,
  FivemCitizensStatus,
  FivemPluginStatus,
  PeripheralBatteries,
  PluginDownloadProgress,
  PortablePaths,
  TabId,
} from "../types";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";
import { TabOrderEditor } from "./TabOrderEditor";

function SectionTitle({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Package;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2 text-[11px] font-mono-code uppercase tracking-[0.16em] text-zinc-500">
        <Icon className="w-3.5 h-3.5" aria-hidden="true" />
        {title}
      </div>
      {children}
    </div>
  );
}

const BATTERY_THRESHOLD_PRESETS = [10, 15, 20, 25, 30] as const;

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default ${
        checked
          ? "bg-white border-white"
          : "bg-white/[0.06] border-white/[0.15] hover:border-white/30"
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? "translate-x-[18px] bg-black" : "translate-x-[2px] bg-zinc-400"
        }`}
      />
    </button>
  );
}

interface SettingsTabProps {
  onPluginChanged?: () => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
  tabOrder: TabId[];
  onChangeTabOrder: (order: TabId[] | null) => void;
  batteryAlerts: BatteryAlertSettings;
  onChangeBatteryAlerts: (next: BatteryAlertSettings) => void;
  batteries: PeripheralBatteries;
  portablePaths: PortablePaths | null;
  appVersion: string;
}

export function SettingsTab({
  onPluginChanged,
  onNotify,
  tabOrder,
  onChangeTabOrder,
  batteryAlerts,
  onChangeBatteryAlerts,
  batteries,
  portablePaths,
  appVersion,
}: SettingsTabProps) {
  const [pluginStatus, setPluginStatus] = useState<FivemPluginStatus | null>(null);
  const [citizensStatus, setCitizensStatus] = useState<FivemCitizensStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [busyPlugin, setBusyPlugin] = useState<"install" | "import" | "uninstall" | null>(null);
  const [busyCitizenId, setBusyCitizenId] = useState<string | null>(null);
  const [dlProgress, setDlProgress] = useState<PluginDownloadProgress | null>(null);
  const [citizenDlProgress, setCitizenDlProgress] = useState<FivemCitizenProgress | null>(null);
  const [testingNotify, setTestingNotify] = useState(false);

  const updateBatteryAlerts = (patch: Partial<BatteryAlertSettings>) => {
    onChangeBatteryAlerts({ ...batteryAlerts, ...patch });
  };

  const handleTestNotification = async () => {
    setTestingNotify(true);
    try {
      const res = await sendWindowsNotification(
        `Teste de alerta de bateria (${batteryAlerts.lowThreshold}%)`,
        `Quando um periférico monitorado atingir ${batteryAlerts.lowThreshold}% ou menos, o ForgePC avisará assim no Windows.`,
        { silent: !batteryAlerts.sound, tag: "test" }
      );
      onNotify?.(
        res.ok ? "success" : "error",
        res.ok
          ? "Notificação de teste enviada ao Windows (verifique a Central de Ações se o Não Perturbe estiver ativo)."
          : res.message
      );
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setTestingNotify(false);
    }
  };

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const [st, cz] = await Promise.all([getFivemPluginStatus(), getFivemCitizensStatus()]);
      setPluginStatus(st);
      setCitizensStatus(cz);
    } catch {
      setPluginStatus(null);
      setCitizensStatus(null);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
    let unlistenPlugin: (() => void) | undefined;
    let unlistenCitizen: (() => void) | undefined;
    subscribePluginDownloadProgress((ev) => setDlProgress(ev)).then((fn) => {
      unlistenPlugin = fn;
    });
    subscribeFivemCitizenProgress((ev) => setCitizenDlProgress(ev)).then((fn) => {
      unlistenCitizen = fn;
    });
    return () => {
      if (unlistenPlugin) unlistenPlugin();
      if (unlistenCitizen) unlistenCitizen();
    };
  }, [refreshStatus]);

  const handleDownloadCitizen = async (citizenId: string) => {
    setBusyCitizenId(citizenId);
    setCitizenDlProgress(null);
    try {
      const res = await downloadFivemCitizenPack(citizenId);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshStatus();
    } finally {
      setBusyCitizenId(null);
      setCitizenDlProgress(null);
    }
  };

  const handleRemoveCitizenCache = async (citizenId: string) => {
    setBusyCitizenId(citizenId);
    try {
      const res = await removeFivemCitizenCache(citizenId);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshStatus();
    } finally {
      setBusyCitizenId(null);
    }
  };

  const handleInstallPlugin = async () => {
    setBusyPlugin("install");
    setDlProgress({
      pluginId: "fivem-pack",
      percent: 1,
      downloadedMb: 0,
      totalMb: 421.6,
      stage: "downloading",
    });
    try {
      const res = await installFivemPlugin();
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshStatus();
      onPluginChanged?.();
    } finally {
      setBusyPlugin(null);
      setDlProgress(null);
    }
  };

  const handleImportPlugin = async () => {
    setBusyPlugin("import");
    try {
      const res = await importFivemPluginDialog();
      if (!res) return;
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshStatus();
      onPluginChanged?.();
    } finally {
      setBusyPlugin(null);
    }
  };

  const handleUninstallPlugin = async () => {
    setBusyPlugin("uninstall");
    try {
      const res = await uninstallFivemPlugin();
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshStatus();
      onPluginChanged?.();
    } finally {
      setBusyPlugin(null);
    }
  };

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="settings" />
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Configurações
          </h1>
          <p className="text-[13px] text-zinc-400">
            Configure alertas do Windows, organize a barra lateral, gerencie módulos opcionais e veja onde o ForgePC guarda seus dados.
          </p>
        </div>
      </div>

      {/* Section: Windows Battery Notifications */}
      <section className="space-y-3">
        <SectionTitle icon={Bell} title="Notificações do Windows · Bateria dos periféricos">
          <button
            onClick={handleTestNotification}
            disabled={testingNotify}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5 text-zinc-400" />
            {testingNotify ? "Enviando..." : "Testar notificação"}
          </button>
        </SectionTitle>

        <SpotlightCard active={batteryAlerts.enabled} className="rounded-xl p-5 space-y-5">
          {/* Master Toggle */}
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <BatteryLow className="w-4 h-4 text-white shrink-0" />
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-white">
                  Alertas de bateria no Windows
                </h2>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-mono-code ${
                    batteryAlerts.enabled
                      ? "bg-white text-black font-bold"
                      : "bg-white/[0.06] border border-white/[0.1] text-zinc-400"
                  }`}
                >
                  {batteryAlerts.enabled ? "ATIVO" : "DESATIVADO"}
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Exibe uma notificação nativa do Windows quando a bateria dos periféricos sem fio atingir o nível escolhido (mesmo com o ForgePC minimizado).
              </p>
            </div>
            <ToggleSwitch
              checked={batteryAlerts.enabled}
              onChange={(enabled) => updateBatteryAlerts({ enabled })}
              ariaLabel="Ativar notificações de bateria no Windows"
            />
          </div>

          <div
            className={`space-y-4 pt-4 border-t border-white/[0.06] transition-opacity ${
              batteryAlerts.enabled ? "opacity-100" : "opacity-45 pointer-events-none"
            }`}
          >
            {/* Threshold Selector */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-medium text-zinc-100">
                    Avisar quando a bateria baixar para
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Dispara uma vez ao cruzar o limite enquanto o periférico não estiver carregando.
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white/[0.07] border border-white/[0.12] text-sm font-mono-code font-semibold text-white tabular-nums">
                  ≤ {batteryAlerts.lowThreshold}%
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  {BATTERY_THRESHOLD_PRESETS.map((pct) => {
                    const active = batteryAlerts.lowThreshold === pct;
                    return (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => updateBatteryAlerts({ lowThreshold: pct })}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-mono-code tabular-nums transition-colors cursor-pointer border ${
                          active
                            ? "bg-white text-black border-white font-bold"
                            : "bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white hover:border-white/20"
                        }`}
                      >
                        {pct}%
                      </button>
                    );
                  })}
                </div>

                <div className="flex-1 min-w-[160px] flex items-center gap-2.5">
                  <span className="text-[10px] font-mono-code text-zinc-600 tabular-nums">
                    {BATTERY_ALERT_MIN}%
                  </span>
                  <input
                    type="range"
                    min={BATTERY_ALERT_MIN}
                    max={BATTERY_ALERT_MAX}
                    step={1}
                    value={batteryAlerts.lowThreshold}
                    onChange={(e) =>
                      updateBatteryAlerts({ lowThreshold: Number(e.target.value) })
                    }
                    aria-label="Porcentagem mínima para alerta de bateria baixa"
                    className="flex-1 accent-white h-1.5 bg-white/10 rounded-lg cursor-pointer"
                  />
                  <span className="text-[10px] font-mono-code text-zinc-600 tabular-nums">
                    {BATTERY_ALERT_MAX}%
                  </span>
                </div>
              </div>
            </div>

            {/* Peripherals selector */}
            <div className="space-y-2">
              <div className="text-[12px] font-medium text-zinc-300">
                Periféricos monitorados
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    { kind: "mouse", label: "Mouse", icon: Mouse, info: batteries.mouse },
                    { kind: "headset", label: "Headset", icon: Headphones, info: batteries.headset },
                    { kind: "controller", label: "Controle", icon: Gamepad2, info: batteries.controller },
                  ] as const
                ).map(({ kind, label, icon: Icon, info }) => {
                  const active = batteryAlerts[kind as PeripheralKind];
                  const statusText = info
                    ? info.connected
                      ? `${info.deviceName} · ${info.percent}%${info.charging ? " ⚡" : ""}`
                      : `${info.deviceName} · Off`
                    : "Nenhum detectado";
                  return (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => updateBatteryAlerts({ [kind]: !active })}
                      className={`flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        active
                          ? "bg-white/[0.06] border-white/25 text-white"
                          : "bg-[#0A0A0C] border-white/[0.07] text-zinc-500 hover:border-white/15"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${active ? "text-white" : "text-zinc-600"}`} />
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium truncate">{label}</div>
                          <div className="text-[10.5px] font-mono-code text-zinc-500 truncate" title={statusText}>
                            {statusText}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                          active
                            ? "bg-white border-white text-black"
                            : "border-white/20 bg-transparent"
                        }`}
                      >
                        {active && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Extra toggles: Full Charge + Sound */}
            <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0C] divide-y divide-white/[0.05]">
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <BatteryCharging className="w-4 h-4 text-zinc-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-zinc-200">
                      Avisar quando atingir 100% (carga completa)
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Notifica quando um periférico no cabo terminar de carregar.
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={batteryAlerts.notifyFull}
                  onChange={(notifyFull) => updateBatteryAlerts({ notifyFull })}
                  ariaLabel="Avisar quando a bateria atingir 100%"
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {batteryAlerts.sound ? (
                    <Volume2 className="w-4 h-4 text-zinc-400 shrink-0" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-zinc-200">
                      Tocar som do Windows
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      Desative para receber apenas o banner silencioso.
                    </div>
                  </div>
                </div>
                <ToggleSwitch
                  checked={batteryAlerts.sound}
                  onChange={(sound) => updateBatteryAlerts({ sound })}
                  ariaLabel="Tocar som padrão do Windows nas notificações"
                />
              </div>
            </div>

            <div className="text-[11px] text-zinc-500">
              Anti-spam automático: cada periférico avisa uma única vez e só volta a notificar depois de carregar ou subir +5% acima do limite.
            </div>
          </div>
        </SpotlightCard>
      </section>

      {/* Section: Interface */}
      <section className="space-y-3">
        <SectionTitle icon={LayoutList} title="Interface · Ordem das abas" />
        <TabOrderEditor order={tabOrder} onChange={onChangeTabOrder} />
      </section>

      {/* Section: Optional Plugins */}
      <section className="space-y-3">
        <SectionTitle icon={Package} title="Módulos & Plugins opcionais">
          <button
            onClick={refreshStatus}
            disabled={loadingStatus || busyPlugin !== null}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? "animate-spin" : ""}`} />
            Atualizar status
          </button>
        </SectionTitle>

        <SpotlightCard
          active={Boolean(pluginStatus?.installed)}
          className="rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <Package className="w-4 h-4 text-white shrink-0" />
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-white">
                  Pacote FiveM Completo (Plugin)
                </h2>
                {pluginStatus?.installed ? (
                  <span className="px-2 py-0.5 rounded bg-white text-black text-[10px] font-mono-code font-bold inline-flex items-center gap-1">
                    <Check className="w-3 h-3 stroke-[3]" />
                    INSTALADO
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-zinc-400 text-[10px] font-mono-code">
                    NÃO INSTALADO (MODO LEVE)
                  </span>
                )}
              </div>

              <p className="text-xs text-zinc-400 leading-relaxed">
                Inclui todos os arquivos de mods do FiveM sob demanda: <strong className="text-zinc-200">Ks Graphic V3 (iKsI)</strong>,{" "}
                <strong className="text-zinc-200">11 Mods Gráficos .rpf (iKsM)</strong>,{" "}
                <strong className="text-zinc-200">Mod de Som Paintball</strong> e{" "}
                <strong className="text-zinc-200">ReShade + 28 presets (iKsR)</strong>.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] font-mono-code text-zinc-500">
                <span>
                  Tamanho:{" "}
                  <strong className="text-zinc-300">
                    {pluginStatus?.installed
                      ? `${pluginStatus.sizeMb.toFixed(1)} MB`
                      : "~421 MB (download)"}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Arquivos:{" "}
                  <strong className="text-zinc-300">
                    {pluginStatus?.installed ? pluginStatus.entryCount : "1.279"}
                  </strong>
                </span>
                {pluginStatus?.installed && (
                  <>
                    <span>·</span>
                    <span className="truncate max-w-md" title={pluginStatus.path}>
                      Origem: {pluginStatus.source === "embedded" ? "Embutido no .exe" : pluginStatus.path}
                    </span>
                  </>
                )}
              </div>
            </div>

            {pluginStatus && (
              <button
                onClick={() => openFolder(pluginStatus.pluginsDir, true)}
                className="btn-mono-secondary shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                Pasta Plugins
              </button>
            )}
          </div>

          {/* Progress Bar while downloading */}
          {busyPlugin === "install" && dlProgress && (
            <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-300 tabular-nums">
                <span>
                  {dlProgress.stage === "verifying"
                    ? "Validando integridade dos 1.279 arquivos ZIP..."
                    : "Baixando Pacote FiveM do GitHub Releases..."}
                </span>
                <span>
                  {dlProgress.percent}% ({dlProgress.downloadedMb.toFixed(0)} /{" "}
                  {dlProgress.totalMb.toFixed(0)} MB)
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-200"
                  style={{ width: `${Math.max(2, dlProgress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-2">
              {!pluginStatus?.installed ? (
                <>
                  <button
                    onClick={handleInstallPlugin}
                    disabled={busyPlugin !== null}
                    className="btn-mono-primary px-4 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {busyPlugin === "install"
                      ? "Baixando Plugin..."
                      : "Baixar e Instalar Plugin (421 MB)"}
                  </button>
                  <button
                    onClick={handleImportPlugin}
                    disabled={busyPlugin !== null}
                    title="Se você já tem o ks_graphic_v3.zip no PC ou pendrive, importe offline"
                    className="btn-mono-secondary px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5 text-zinc-400" />
                    {busyPlugin === "import" ? "Importando..." : "Importar .zip Local"}
                  </button>
                </>
              ) : (
                <>
                  {pluginStatus.source === "plugin" && (
                    <button
                      onClick={handleUninstallPlugin}
                      disabled={busyPlugin !== null}
                      className="btn-mono-secondary px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5 hover:!border-white/35"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-zinc-300" />
                      {busyPlugin === "uninstall"
                        ? "Desinstalando..."
                        : "Desinstalar Plugin (Liberar 421 MB)"}
                    </button>
                  )}
                  <button
                    onClick={handleInstallPlugin}
                    disabled={busyPlugin !== null}
                    className="btn-mono-secondary px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-zinc-400" />
                    Reinstalar / Atualizar Plugin
                  </button>
                </>
              )}
            </div>

            <span className="text-[11px] text-zinc-500">
              Presets 2K/Low e Limpador de Cache funcionam mesmo sem o plugin.
            </span>
          </div>
        </SpotlightCard>

        {/* FiveM Citizens On-Demand Addons */}
        {citizensStatus && (
          <SpotlightCard
            active={citizensStatus.packs.some((p) => p.cached)}
            className="rounded-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Package className="w-4 h-4 text-white shrink-0" />
                  <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-white">
                    Citizens do FiveM (Addon sob demanda)
                  </h2>
                  <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-zinc-300 text-[10px] font-mono-code tabular-nums">
                    {citizensStatus.packs.filter((p) => p.cached).length}/{citizensStatus.packs.length} EM CACHE
                  </span>
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Baixadas automaticamente do GitHub ao trocar o gráfico do FiveM (Bonito / Feio) e mantidas em cache portátil para trocas instantâneas sem pesar no <span className="font-mono-code text-zinc-300">ForgePC.exe</span>.
                </p>
              </div>

              <button
                onClick={() => openFolder(citizensStatus.citizensCacheDir, true)}
                className="btn-mono-secondary shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                Pasta Citizens
              </button>
            </div>

            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0A0A0C]">
              {citizensStatus.packs.map((pack) => {
                const isBusyThis = busyCitizenId === pack.id;
                const progress =
                  isBusyThis && citizenDlProgress?.citizenId === pack.id
                    ? citizenDlProgress
                    : null;
                return (
                  <div key={pack.id} className="p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-white">{pack.name}</span>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[9.5px] font-mono-code uppercase text-zinc-400">
                            {pack.mode === "ultra" ? "Modo Bonito" : "Modo Batata"}
                          </span>
                          {pack.cached ? (
                            <span className="px-1.5 py-0.5 rounded bg-white text-black text-[9.5px] font-mono-code font-bold">
                              EM CACHE · {pack.cachedSizeMb.toFixed(1)} MB
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-white/[0.04] text-[9.5px] font-mono-code text-zinc-500 tabular-nums">
                              {pack.sizeMb.toFixed(1)} MB (GitHub)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500">{pack.description}</div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {pack.cached ? (
                          <button
                            onClick={() => handleRemoveCitizenCache(pack.id)}
                            disabled={busyCitizenId !== null || busyPlugin !== null}
                            className="btn-mono-secondary px-3 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                          >
                            <Trash2 className="w-3 h-3 text-zinc-400" />
                            {isBusyThis ? "Removendo..." : "Limpar cache"}
                          </button>
                        ) : (
                          <button
                            onClick={() => handleDownloadCitizen(pack.id)}
                            disabled={busyCitizenId !== null || busyPlugin !== null}
                            className="btn-mono-secondary px-3 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40 flex items-center gap-1.5"
                          >
                            <Download className="w-3 h-3 text-zinc-300" />
                            {isBusyThis ? "Baixando..." : "Baixar agora"}
                          </button>
                        )}
                      </div>
                    </div>

                    {progress && (
                      <div className="space-y-1 pt-1">
                        <div className="flex items-center justify-between text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                          <span>
                            {progress.stage === "verifying"
                              ? "Verificando SHA-256..."
                              : "Baixando do GitHub Releases..."}
                          </span>
                          <span>
                            {progress.percent}% ({progress.downloadedMb.toFixed(1)} / {progress.totalMb.toFixed(1)} MB)
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full bg-white transition-all duration-150"
                            style={{ width: `${Math.max(3, progress.percent)}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </SpotlightCard>
        )}
      </section>

      {/* Section: Data & About */}
      <section className="space-y-3">
        <SectionTitle icon={Database} title={`Dados do ForgePC · ${appVersion}`} />
        {portablePaths ? (
          <div className="rounded-xl border border-white/[0.08] bg-[#0A0A0C] divide-y divide-white/[0.05]">
            <div className="px-4 py-2.5 text-xs text-zinc-400">
              {portablePaths.isPortableNextToExe
                ? "Modo portátil: perfil, downloads e backups ficam ao lado do .exe (leve num pendrive e formate sem perder nada)."
                : "Os dados ficam na pasta de dados do usuário do Windows."}
            </div>
            {[
              { label: "Perfil", path: portablePaths.profilePath, folder: portablePaths.dataDir },
              { label: "Pasta de dados", path: portablePaths.dataDir, folder: portablePaths.dataDir },
              { label: "Downloads", path: portablePaths.downloadsDir, folder: portablePaths.downloadsDir },
              { label: "Backups", path: portablePaths.backupsDir, folder: portablePaths.backupsDir },
            ].map((row) => (
              <div key={row.label} className="flex items-center gap-3 px-4 py-2.5">
                <span className="w-28 shrink-0 text-[12px] text-zinc-300">{row.label}</span>
                <span
                  className="flex-1 min-w-0 truncate text-[11.5px] font-mono-code text-zinc-500"
                  title={row.path}
                >
                  {row.path}
                </span>
                <button
                  onClick={() => {
                    navigator.clipboard
                      .writeText(row.path)
                      .then(() => onNotify?.("info", `Caminho copiado: ${row.label}`))
                      .catch(() => onNotify?.("error", "Não foi possível copiar."));
                  }}
                  title="Copiar caminho"
                  aria-label={`Copiar caminho de ${row.label}`}
                  className="p-1.5 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => openFolder(row.folder, true)}
                  title="Abrir pasta"
                  aria-label={`Abrir pasta de ${row.label}`}
                  className="p-1.5 rounded-md text-zinc-500 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-zinc-500">Carregando caminhos…</div>
        )}
      </section>
    </div>
  );
}
