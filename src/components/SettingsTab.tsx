import {
  Check,
  Copy,
  Database,
  Download,
  FolderOpen,
  LayoutList,
  Package,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  getFivemPluginStatus,
  importFivemPluginDialog,
  installFivemPlugin,
  openFolder,
  subscribePluginDownloadProgress,
  uninstallFivemPlugin,
} from "../lib/tauriBridge";
import type { FivemPluginStatus, PluginDownloadProgress, PortablePaths, TabId } from "../types";
import { SpotlightCard } from "./SpotlightCard";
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
import { TabEyebrow } from "./TabEyebrow";

interface SettingsTabProps {
  onPluginChanged?: () => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
  tabOrder: TabId[];
  onChangeTabOrder: (order: TabId[] | null) => void;
  portablePaths: PortablePaths | null;
  appVersion: string;
}

export function SettingsTab({
  onPluginChanged,
  onNotify,
  tabOrder,
  onChangeTabOrder,
  portablePaths,
  appVersion,
}: SettingsTabProps) {
  const [pluginStatus, setPluginStatus] = useState<FivemPluginStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [busyPlugin, setBusyPlugin] = useState<"install" | "import" | "uninstall" | null>(null);
  const [dlProgress, setDlProgress] = useState<PluginDownloadProgress | null>(null);

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const st = await getFivemPluginStatus();
      setPluginStatus(st);
    } catch {
      setPluginStatus(null);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
    let unlisten: (() => void) | undefined;
    subscribePluginDownloadProgress((ev) => setDlProgress(ev)).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [refreshStatus]);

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
            Organize a barra lateral, gerencie módulos opcionais e veja onde o ForgePC guarda seus dados.
          </p>
        </div>
      </div>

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
