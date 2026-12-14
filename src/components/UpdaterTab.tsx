import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  Minus,
  Monitor,
  Package,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wifi,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  applySelfUpdate,
  checkSelfUpdate,
  downloadAndRunDriverInstaller,
  installWindowsDriverUpdates,
  openExternalUrl,
  relaunchAsAdmin,
  scanDriversAndBios,
  subscribeDriverDownloadProgress,
  subscribeDriverScanSteps,
  subscribeSelfUpdateProgress,
} from "../lib/tauriBridge";
import type {
  DriverBiosScanReport,
  DriverDownloadProgress,
  DriverScanStep,
  DriverScanStepId,
  DriverUpdateItem,
  SelfUpdateInfo,
  SelfUpdateProgress,
  WingetUpgradeItem,
} from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface UpdaterTabProps {
  appVersion: string;
  isAdmin: boolean;
  selfUpdate: SelfUpdateInfo | null;
  onSelfUpdateInfo: (info: SelfUpdateInfo) => void;
  upgrades: WingetUpgradeItem[];
  scanning: boolean;
  hasScanned: boolean;
  isBusy: boolean;
  onScan: () => void;
  onUpgradeOne: (item: WingetUpgradeItem) => void;
  onUpgradeAll: () => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

type UpdaterSubTab = "drivers" | "apps";

function formatBrDate(iso: string | null | undefined): string {
  if (!iso || iso === "N/D") return "N/D";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatAgeLabel(ageDays: number | null | undefined): string {
  if (ageDays == null) return "";
  if (ageDays < 30) return `${ageDays} dia(s)`;
  if (ageDays < 365) {
    const months = Math.max(1, Math.round(ageDays / 30.4));
    return `${months} ${months === 1 ? "mês" : "meses"}`;
  }
  const years = (ageDays / 365.25).toFixed(1).replace(".", ",");
  return `${years} anos`;
}

const SCAN_STEPS: { id: DriverScanStepId; label: string }[] = [
  { id: "local", label: "BIOS, placa-mãe e drivers instalados" },
  { id: "windows_update", label: "Windows Update (drivers e firmware)" },
  { id: "nvidia", label: "Driver oficial da NVIDIA" },
  { id: "motherboard", label: "Site do fabricante da placa-mãe" },
];

const SCAN_STATE_LABEL: Record<string, string> = {
  waiting: "Na fila",
  running: "Verificando...",
  done: "Pronto",
  skipped: "Não se aplica",
  error: "Indisponível",
};

/** Lista de etapas da varredura com progresso real vindo do backend. */
function DriverScanProgress({
  steps,
  elapsed,
  compact = false,
}: {
  steps: Partial<Record<DriverScanStepId, DriverScanStep>>;
  elapsed: number;
  compact?: boolean;
}) {
  const finished = SCAN_STEPS.filter((s) => {
    const st = steps[s.id]?.state;
    return st === "done" || st === "skipped" || st === "error";
  }).length;
  const pct = Math.max(6, Math.round((finished / SCAN_STEPS.length) * 100));
  const wuaRunning = steps.windows_update?.state === "running";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`mono-card rounded-2xl ${compact ? "p-4 space-y-3" : "p-6 sm:p-8 space-y-5"}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <RefreshCw className={`${compact ? "w-4 h-4" : "w-5 h-5"} text-white animate-spin shrink-0`} />
          <div className="min-w-0">
            <p className={`${compact ? "text-[13px]" : "text-[15px]"} font-semibold text-white`}>
              Verificando drivers e BIOS
            </p>
            {!compact && (
              <p className="text-[12.5px] text-zinc-400">
                Pode levar até 1 minuto. Você pode continuar usando o app enquanto isso.
              </p>
            )}
          </div>
        </div>
        <span className="shrink-0 font-mono-code text-[13px] text-zinc-200 tabular-nums">
          {finished}/{SCAN_STEPS.length} · {elapsed}s
        </span>
      </div>

      <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
        <div className="h-full rounded-full bg-white transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
      </div>

      <ul className={`grid gap-1.5 ${compact ? "sm:grid-cols-2" : ""}`}>
        {SCAN_STEPS.map((s) => {
          const state = steps[s.id]?.state ?? "waiting";
          return (
            <li
              key={s.id}
              className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 ${
                state === "running" ? "border-white/[0.18] bg-white/[0.04]" : "border-white/[0.06] bg-[#0A0A0C]"
              }`}
            >
              <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                {state === "running" ? (
                  <RefreshCw className="w-3.5 h-3.5 text-white animate-spin" />
                ) : state === "done" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                ) : state === "error" ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                ) : state === "skipped" ? (
                  <Minus className="w-3.5 h-3.5 text-zinc-500" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-600" />
                )}
              </span>
              <span title={s.label} className={`flex-1 min-w-0 truncate text-[12.5px] ${state === "waiting" || state === "skipped" ? "text-zinc-500" : "text-zinc-100"}`}>
                {s.label}
              </span>
              <span className="shrink-0 text-[11.5px] font-mono-code text-zinc-400">{SCAN_STATE_LABEL[state]}</span>
            </li>
          );
        })}
      </ul>

      {wuaRunning && elapsed >= 8 && (
        <p className="text-[12px] text-zinc-400">
          O Windows Update é a parte mais lenta: ele consulta o catálogo oficial da Microsoft para o seu hardware.
        </p>
      )}
    </div>
  );
}

function DriverCategoryIcon({ category }: { category: string }) {
  switch (category) {
    case "GPU":
      return <Monitor className="w-4 h-4 text-sky-300" />;
    case "BIOS / Firmware":
      return <Cpu className="w-4 h-4 text-amber-300" />;
    case "Rede":
    case "Bluetooth":
      return <Wifi className="w-4 h-4 text-emerald-300" />;
    case "Armazenamento":
      return <HardDrive className="w-4 h-4 text-violet-300" />;
    default:
      return <Wrench className="w-4 h-4 text-zinc-300" />;
  }
}

export function UpdaterTab({
  appVersion,
  isAdmin,
  selfUpdate,
  onSelfUpdateInfo,
  upgrades,
  scanning,
  hasScanned,
  isBusy,
  onScan,
  onUpgradeOne,
  onUpgradeAll,
  onNotify,
}: UpdaterTabProps) {
  const [subTab, setSubTab] = useState<UpdaterSubTab>("drivers");

  // ForgePC self-update state
  const [checkingSelf, setCheckingSelf] = useState(false);
  const [updatingSelf, setUpdatingSelf] = useState(false);
  const [selfProgress, setSelfProgress] = useState<SelfUpdateProgress | null>(null);

  // Drivers & BIOS state
  const [driverReport, setDriverReport] = useState<DriverBiosScanReport | null>(null);
  const [scanningDrivers, setScanningDrivers] = useState(false);
  const [installingDriverId, setInstallingDriverId] = useState<string | null>(null);
  const [driverProgress, setDriverProgress] = useState<DriverDownloadProgress | null>(null);
  const [showInstalledDrivers, setShowInstalledDrivers] = useState(false);
  const [driverCategoryFilter, setDriverCategoryFilter] = useState<string>("Todos");
  const [scanSteps, setScanSteps] = useState<Partial<Record<DriverScanStepId, DriverScanStep>>>({});
  const [scanStartedAt, setScanStartedAt] = useState<number | null>(null);
  const [scanElapsed, setScanElapsed] = useState(0);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    subscribeDriverScanSteps((ev) => setScanSteps((prev) => ({ ...prev, [ev.step]: ev }))).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!scanningDrivers || scanStartedAt == null) return;
    const tick = () => setScanElapsed(Math.floor((Date.now() - scanStartedAt) / 1000));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [scanningDrivers, scanStartedAt]);

  useEffect(() => {
    let unlistenSelf: (() => void) | undefined;
    let unlistenDriver: (() => void) | undefined;

    subscribeSelfUpdateProgress((ev) => setSelfProgress(ev)).then((fn) => {
      unlistenSelf = fn;
    });
    subscribeDriverDownloadProgress((ev) => setDriverProgress(ev)).then((fn) => {
      unlistenDriver = fn;
    });

    return () => {
      if (unlistenSelf) unlistenSelf();
      if (unlistenDriver) unlistenDriver();
    };
  }, []);

  const handleScanDriversAndBios = useCallback(async () => {
    setScanSteps({});
    setScanElapsed(0);
    setScanStartedAt(Date.now());
    setScanningDrivers(true);
    try {
      const report = await scanDriversAndBios();
      setDriverReport(report);
      const count = report.pendingUpdates.length;
      if (count > 0) {
        onNotify?.(
          "info",
          `${count} atualização(ões) de driver/firmware encontrada(s) · BIOS ${report.bios.currentVersion}.`
        );
      } else {
        onNotify?.(
          "success",
          `Drivers verificados! Nenhum driver pendente · BIOS ${report.bios.currentVersion}.`
        );
      }
    } catch (e) {
      onNotify?.("error", `Falha ao verificar drivers e BIOS: ${String(e)}`);
    } finally {
      setScanningDrivers(false);
    }
  }, [onNotify]);

  // Auto-scan Drivers & BIOS on first open of this tab
  useEffect(() => {
    if (subTab === "drivers" && !driverReport && !scanningDrivers) {
      handleScanDriversAndBios();
    }
  }, [subTab, driverReport, scanningDrivers, handleScanDriversAndBios]);

  const handleCheckSelf = async () => {
    setCheckingSelf(true);
    try {
      const info = await checkSelfUpdate();
      onSelfUpdateInfo(info);
      onNotify?.(
        info.updateAvailable ? "info" : info.checkedOk ? "success" : "info",
        info.statusMessage
      );
    } finally {
      setCheckingSelf(false);
    }
  };

  const handleApplySelf = async () => {
    if (!selfUpdate || updatingSelf) return;
    setUpdatingSelf(true);
    setSelfProgress({
      percent: 1,
      downloadedMb: 0,
      totalMb: selfUpdate.assetSizeMb || 6,
      stage: "downloading",
    });
    const res = await applySelfUpdate();
    if (!res.ok) {
      setUpdatingSelf(false);
      if (res.detail === "needs_admin") {
        onNotify?.("info", res.message);
        await relaunchAsAdmin();
      } else {
        onNotify?.("error", res.message);
      }
    }
  };

  const handleInstallSingleDriver = async (item: DriverUpdateItem) => {
    if (installingDriverId) return;

    if (item.source === "nvidia_official" && item.downloadUrl) {
      setInstallingDriverId(item.id);
      setDriverProgress({
        driverId: item.id,
        percent: 1,
        downloadedMb: 0,
        totalMb: item.sizeMb || 900,
        stage: "downloading",
      });
      try {
        const res = await downloadAndRunDriverInstaller({
          driverId: item.id,
          name: item.name,
          url: item.downloadUrl,
          version: item.availableVersion,
        });
        onNotify?.(res.ok ? "success" : "error", res.message);
      } catch (e) {
        onNotify?.("error", `Erro ao baixar driver: ${String(e)}`);
      } finally {
        setInstallingDriverId(null);
        setDriverProgress(null);
      }
      return;
    }

    if (item.source === "windows_update" && item.wuaUpdateId) {
      setInstallingDriverId(item.id);
      try {
        const res = await installWindowsDriverUpdates([item.wuaUpdateId]);
        onNotify?.(res.ok ? "success" : "error", res.message);
        if (res.ok) {
          await handleScanDriversAndBios();
        }
      } catch (e) {
        onNotify?.("error", `Erro ao instalar via Windows Update: ${String(e)}`);
      } finally {
        setInstallingDriverId(null);
      }
      return;
    }

    if (item.downloadUrl) {
      await openExternalUrl(item.downloadUrl);
    }
  };

  const handleInstallAllWindowsDrivers = async () => {
    if (!driverReport || installingDriverId) return;
    const wuaIds = driverReport.pendingUpdates
      .filter((u) => u.source === "windows_update" && u.wuaUpdateId)
      .map((u) => u.wuaUpdateId as string);
    if (wuaIds.length === 0) return;

    setInstallingDriverId("__all_wua__");
    try {
      const res = await installWindowsDriverUpdates(wuaIds);
      onNotify?.(res.ok ? "success" : "error", res.message);
      if (res.ok) {
        await handleScanDriversAndBios();
      }
    } catch (e) {
      onNotify?.("error", `Erro ao instalar drivers: ${String(e)}`);
    } finally {
      setInstallingDriverId(null);
    }
  };

  const handleCopyModel = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify?.("info", `Modelo "${text}" copiado!`);
    } catch {
      onNotify?.("error", "Não foi possível copiar.");
    }
  };

  const wuaPendingCount = useMemo(
    () =>
      driverReport?.pendingUpdates.filter((u) => u.source === "windows_update").length ?? 0,
    [driverReport]
  );

  const installedCategories = useMemo(() => {
    if (!driverReport) return ["Todos"];
    const set = new Set<string>(["Todos"]);
    driverReport.installedDrivers.forEach((d) => set.add(d.category));
    return Array.from(set);
  }, [driverReport]);

  const filteredInstalledDrivers = useMemo(() => {
    if (!driverReport) return [];
    if (driverCategoryFilter === "Todos") return driverReport.installedDrivers;
    return driverReport.installedDrivers.filter((d) => d.category === driverCategoryFilter);
  }, [driverReport, driverCategoryFilter]);

  const bios = driverReport?.bios ?? null;
  const driverPendingCount = driverReport?.pendingUpdates.length ?? 0;

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* ForgePC Self-Update Compact Card */}
      <SpotlightCard className="rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Sparkles className="w-4 h-4 text-white shrink-0" />
              <h2 className="text-sm font-semibold text-white">
                ForgePC {appVersion} · Auto-Atualizador (GitHub Releases)
              </h2>
              {selfUpdate?.updateAvailable && (
                <span className="px-2 py-0.5 rounded bg-white text-black text-[10px] font-mono-code font-bold">
                  NOVA: {selfUpdate.latestVersion}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400">
              {selfUpdate
                ? selfUpdate.statusMessage
                : "Verifica automaticamente se existe uma nova versão do ForgePC no GitHub."}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleCheckSelf}
              disabled={checkingSelf || updatingSelf}
              className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingSelf ? "animate-spin" : ""}`} />
              {checkingSelf ? "Checando..." : "Verificar ForgePC"}
            </button>

            {selfUpdate?.updateAvailable && (
              <button
                onClick={handleApplySelf}
                disabled={updatingSelf}
                className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {updatingSelf ? "Atualizando..." : `Atualizar para ${selfUpdate.latestVersion}`}
              </button>
            )}
          </div>
        </div>

        {updatingSelf && selfProgress && (
          <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
            <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-300 tabular-nums">
              <span>
                {selfProgress.stage === "restarting"
                  ? "Substituindo executável e reiniciando..."
                  : selfProgress.stage === "verifying"
                    ? "Verificando integridade..."
                    : "Baixando nova versão..."}
              </span>
              <span>
                {selfProgress.percent}% ({selfProgress.downloadedMb.toFixed(1)} /{" "}
                {selfProgress.totalMb.toFixed(1)} MB)
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-white transition-all duration-200"
                style={{ width: `${Math.max(2, selfProgress.percent)}%` }}
              />
            </div>
          </div>
        )}
      </SpotlightCard>

      {/* Main Header + Mode Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <div className="text-[10px] font-mono-code uppercase tracking-[0.18em] text-zinc-500">
            07 // Drivers, BIOS & Packages
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Atualizador de Drivers, BIOS & Apps
          </h1>
          <p className="text-[13px] text-zinc-400">
            Verifique atualizações de BIOS/UEFI, drivers de GPU, Windows Update (Chipset/Áudio/Rede) e pacotes instalados.
          </p>
        </div>

        {/* Sub-tab Switcher */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B0B0D] border border-white/[0.09]">
          <button
            onClick={() => setSubTab("drivers")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              subTab === "drivers"
                ? "bg-white text-black font-semibold"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            {scanningDrivers ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Cpu className="w-3.5 h-3.5" />
            )}
            Drivers & BIOS
            {scanningDrivers && <span className="sr-only">(verificando)</span>}
            {!scanningDrivers && driverPendingCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono-code leading-none ${
                  subTab === "drivers"
                    ? "bg-black/15 text-black font-bold"
                    : "bg-amber-400/20 text-amber-300"
                }`}
              >
                {driverPendingCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setSubTab("apps")}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              subTab === "apps"
                ? "bg-white text-black font-semibold"
                : "text-zinc-400 hover:text-white"
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            Aplicativos (Winget)
            {upgrades.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono-code leading-none ${
                  subTab === "apps"
                    ? "bg-black/15 text-black font-bold"
                    : "bg-white/15 text-white"
                }`}
              >
                {upgrades.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ============================================================ */}
      {/* SUB-TAB 1: DRIVERS & BIOS                                    */}
      {/* ============================================================ */}
      {subTab === "drivers" && (
        <div className="space-y-5">
          {/* Action Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-zinc-400 flex items-center gap-2 flex-wrap">
              {driverReport ? (
                <>
                  <span>Última verificação às {driverReport.scannedAt}</span>
                  <span>·</span>
                  <span className="font-mono-code text-zinc-500">
                    Windows Update: {driverReport.wuaCheckedOk ? "OK" : "Indisponível"}
                  </span>
                  <span>·</span>
                  <span className="font-mono-code text-zinc-500">
                    GPU Online: {driverReport.gpuCheckedOk ? "NVIDIA WHQL OK" : "Local"}
                  </span>
                </>
              ) : (
                <span>{scanningDrivers ? "Verificando..." : "Ainda não verificado."}</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleScanDriversAndBios}
                disabled={scanningDrivers || !!installingDriverId}
                className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanningDrivers ? "animate-spin" : ""}`} />
                {scanningDrivers ? "Verificando..." : "Reescanear Drivers & BIOS"}
              </button>

              {wuaPendingCount > 1 && (
                <button
                  onClick={handleInstallAllWindowsDrivers}
                  disabled={!!installingDriverId || scanningDrivers}
                  className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  {installingDriverId === "__all_wua__"
                    ? "Instalando..."
                    : `Instalar Drivers Windows (${wuaPendingCount})`}
                </button>
              )}
            </div>
          </div>

          {scanningDrivers && driverReport && (
            <DriverScanProgress steps={scanSteps} elapsed={scanElapsed} compact />
          )}

          {scanningDrivers && !driverReport ? (
            <DriverScanProgress steps={scanSteps} elapsed={scanElapsed} />
          ) : bios ? (
            <>
              {/* BIOS & Motherboard Card */}
              <SpotlightCard className="rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Cpu className="w-4 h-4 text-amber-300 shrink-0" />
                      <span className="text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-400">
                        BIOS / Firmware da Placa-Mãe
                      </span>

                      {bios.status === "update_available" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400 text-black text-[10px] font-mono-code font-bold">
                          <AlertTriangle className="w-3 h-3" />
                          ATUALIZAÇÃO DE BIOS DISPONÍVEL
                        </span>
                      ) : bios.status === "up_to_date" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-[10px] font-mono-code font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          BIOS ATUALIZADA
                        </span>
                      ) : bios.status === "check_recommended" ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10px] font-mono-code font-semibold">
                          <AlertTriangle className="w-3 h-3" />
                          BIOS ANTIGA ({formatAgeLabel(bios.ageDays)})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[10px] font-mono-code font-semibold">
                          <ShieldCheck className="w-3 h-3" />
                          BIOS RECENTE
                        </span>
                      )}
                    </div>

                    <h2 className="text-lg font-semibold text-white tracking-[-0.02em]">
                      {bios.motherboardModel}
                      <span className="ml-2 text-xs font-normal text-zinc-400">
                        ({bios.motherboardVendor})
                      </span>
                    </h2>

                    <p className="text-xs text-zinc-300 leading-relaxed max-w-3xl">
                      {bios.summaryMessage}
                    </p>
                  </div>

                  {/* BIOS Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {bios.wuaUpdateId && (
                      <button
                        onClick={() => {
                          const fw = driverReport?.pendingUpdates.find(
                            (u) => u.wuaUpdateId === bios.wuaUpdateId
                          );
                          if (fw) handleInstallSingleDriver(fw);
                        }}
                        disabled={!!installingDriverId}
                        className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Instalar BIOS via Windows Update
                      </button>
                    )}

                    {bios.downloadUrl && (
                      <button
                        onClick={() => openExternalUrl(bios.downloadUrl!)}
                        className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar BIOS {bios.latestVersion}
                      </button>
                    )}

                    <button
                      onClick={() => openExternalUrl(bios.supportPageUrl)}
                      className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Site Oficial ({bios.cleanModel})
                    </button>

                    <button
                      onClick={() => handleCopyModel(bios.cleanModel)}
                      className="btn-mono-secondary p-2 rounded-lg text-xs cursor-pointer"
                      title={`Copiar modelo "${bios.cleanModel}"`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* BIOS Telemetry Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  <div className="rounded-xl bg-[#070709] border border-white/[0.07] p-3">
                    <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                      Versão Atual
                    </div>
                    <div className="text-sm font-bold font-mono-code text-white mt-0.5 truncate">
                      {bios.currentVersion}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#070709] border border-white/[0.07] p-3">
                    <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                      Data da BIOS
                    </div>
                    <div className="text-sm font-semibold font-mono-code text-zinc-200 mt-0.5 tabular-nums">
                      {formatBrDate(bios.releaseDate)}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#070709] border border-white/[0.07] p-3">
                    <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                      Mais Recente
                    </div>
                    <div
                      className={`text-sm font-bold font-mono-code mt-0.5 truncate ${
                        bios.status === "update_available"
                          ? "text-amber-300"
                          : bios.latestVersion
                            ? "text-emerald-300"
                            : "text-zinc-400"
                      }`}
                    >
                      {bios.latestVersion ?? "Ver site oficial"}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#070709] border border-white/[0.07] p-3">
                    <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                      Modo
                    </div>
                    <div className="text-sm font-semibold font-mono-code text-zinc-200 mt-0.5">
                      {bios.biosMode}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#070709] border border-white/[0.07] p-3">
                    <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                      Secure Boot
                    </div>
                    <div
                      className={`text-sm font-semibold font-mono-code mt-0.5 ${
                        bios.secureBootEnabled === true
                          ? "text-emerald-300"
                          : bios.secureBootEnabled === false
                            ? "text-amber-300"
                            : "text-zinc-400"
                      }`}
                    >
                      {bios.secureBootEnabled === true
                        ? "Ativo"
                        : bios.secureBootEnabled === false
                          ? "Desativado"
                          : "N/D"}
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#070709] border border-white/[0.07] p-3">
                    <div className="text-[10px] font-mono-code uppercase text-zinc-500">
                      TPM
                    </div>
                    <div
                      className={`text-sm font-semibold font-mono-code mt-0.5 ${
                        bios.tpmPresent === true
                          ? "text-emerald-300"
                          : bios.tpmPresent === false
                            ? "text-rose-300"
                            : "text-zinc-400"
                      }`}
                    >
                      {bios.tpmPresent === true
                        ? `Ativo (${bios.tpmVersion ?? "2.0"})`
                        : bios.tpmPresent === false
                          ? "Inativo"
                          : "N/D"}
                    </div>
                  </div>
                </div>

                {bios.latestNotes && (
                  <div className="rounded-lg bg-white/[0.03] border border-white/[0.07] px-3 py-2 text-[11.5px] text-zinc-300">
                    <span className="font-mono-code text-[10px] uppercase text-zinc-500 mr-2">
                      Notas da versão:
                    </span>
                    {bios.latestNotes}
                  </div>
                )}

                <div className="flex items-start gap-2 rounded-lg bg-amber-500/[0.07] border border-amber-400/20 px-3 py-2 text-[11px] text-amber-200/90">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-300" />
                  <span>
                    <strong>Segurança da BIOS:</strong> nunca desligue o PC durante a atualização de BIOS. Se baixar manualmente do site da fabricante, extraia o arquivo em um pendrive FAT32 e atualize pela ferramenta da placa (Q-Flash / EZ Flash / M-Flash).
                  </span>
                </div>
              </SpotlightCard>

              {/* Pending Driver Updates Section */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                    <Download className="w-4 h-4 text-zinc-300" />
                    Atualizações de Drivers Disponíveis
                    <span className="text-[11px] font-mono-code px-2 py-0.5 rounded-md bg-white/[0.08] text-zinc-200">
                      {driverPendingCount}
                    </span>
                  </h2>

                  {!isAdmin && wuaPendingCount > 0 && (
                    <button
                      onClick={() => relaunchAsAdmin().catch(() => {})}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] font-medium hover:bg-amber-500/25 cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Reabrir como Admin p/ instalar via Windows Update
                    </button>
                  )}
                </div>

                {driverReport && driverReport.wuaError && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-3.5 py-2.5 text-xs text-amber-200 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      Aviso ao consultar Windows Update: {driverReport.wuaError}
                    </span>
                  </div>
                )}

                {driverPendingCount === 0 ? (
                  <div className="mono-card rounded-xl p-8 text-center space-y-2">
                    <div className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center mx-auto">
                      <Check className="w-5 h-5 stroke-[2.5]" />
                    </div>
                    <h3 className="text-sm font-semibold text-white pt-1">
                      Todos os drivers verificados estão atualizados
                    </h3>
                    <p className="text-xs text-zinc-400 max-w-md mx-auto">
                      Nenhuma atualização pendente no Windows Update nem versão mais nova da GPU NVIDIA foi encontrada agora.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {driverReport!.pendingUpdates.map((item) => {
                      const isInstallingThis = installingDriverId === item.id;
                      const dlProg =
                        driverProgress && driverProgress.driverId === item.id
                          ? driverProgress
                          : null;

                      return (
                        <SpotlightCard key={item.id} className="rounded-xl p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-start gap-3 min-w-0 flex-1">
                              <div className="w-9 h-9 rounded-lg bg-white/[0.06] border border-white/[0.1] flex items-center justify-center shrink-0">
                                <DriverCategoryIcon category={item.category} />
                              </div>

                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-[13.5px] font-semibold text-white">
                                    {item.name}
                                  </span>
                                  <span className="text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.08] text-zinc-300">
                                    {item.category}
                                  </span>
                                  <span
                                    className={`text-[10px] font-mono-code px-1.5 py-0.5 rounded ${
                                      item.source === "nvidia_official"
                                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-400/25"
                                        : "bg-sky-500/15 text-sky-300 border border-sky-400/25"
                                    }`}
                                  >
                                    {item.source === "nvidia_official"
                                      ? "NVIDIA Oficial WHQL"
                                      : "Windows Update"}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 font-mono-code tabular-nums">
                                  <span>{item.manufacturer}</span>
                                  {item.releaseDate && (
                                    <>
                                      <span>·</span>
                                      <span>{formatBrDate(item.releaseDate)}</span>
                                    </>
                                  )}
                                  {item.sizeMb > 0 && (
                                    <>
                                      <span>·</span>
                                      <span>
                                        {item.sizeMb >= 1024
                                          ? `${(item.sizeMb / 1024).toFixed(2)} GB`
                                          : `${item.sizeMb.toFixed(0)} MB`}
                                      </span>
                                    </>
                                  )}
                                </div>

                                {item.notes && (
                                  <p className="text-[11.5px] text-zinc-400 line-clamp-2">
                                    {item.notes}
                                  </p>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              <div className="flex items-center gap-2 text-xs font-mono-code tabular-nums">
                                {item.currentVersion && (
                                  <>
                                    <span className="px-2 py-0.5 rounded bg-white/[0.04] text-zinc-500">
                                      {item.currentVersion}
                                    </span>
                                    <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                                  </>
                                )}
                                <span className="px-2 py-0.5 rounded bg-white/[0.12] border border-white/[0.18] text-white font-semibold">
                                  {item.availableVersion}
                                </span>
                              </div>

                              <button
                                onClick={() => handleInstallSingleDriver(item)}
                                disabled={!!installingDriverId}
                                className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                              >
                                {isInstallingThis ? (
                                  <>
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                    {dlProg ? `${dlProg.percent}%` : "Instalando..."}
                                  </>
                                ) : (
                                  <>
                                    <Download className="w-3.5 h-3.5" />
                                    {item.source === "nvidia_official"
                                      ? "Baixar & Instalar"
                                      : "Instalar"}
                                  </>
                                )}
                              </button>
                            </div>
                          </div>

                          {/* Live Driver Download Bar */}
                          {isInstallingThis && dlProg && (
                            <div className="space-y-1.5 pt-2 border-t border-white/[0.06]">
                              <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-300 tabular-nums">
                                <span>
                                  {dlProg.stage === "launching"
                                    ? "Abrindo instalador oficial..."
                                    : "Baixando instalador WHQL oficial..."}
                                </span>
                                <span>
                                  {dlProg.percent}% ({dlProg.downloadedMb.toFixed(0)} /{" "}
                                  {dlProg.totalMb.toFixed(0)} MB)
                                </span>
                              </div>
                              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                                <div
                                  className="h-full bg-emerald-400 transition-all duration-150"
                                  style={{ width: `${Math.max(2, dlProg.percent)}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </SpotlightCard>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Installed Drivers Inventory (Collapsible) */}
              {driverReport && driverReport.installedDrivers.length > 0 && (
                <div className="rounded-2xl bg-[#0A0A0C] border border-white/[0.08] overflow-hidden">
                  <button
                    onClick={() => setShowInstalledDrivers((v) => !v)}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-white/[0.025] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 text-left">
                      <Wrench className="w-4 h-4 text-zinc-400" />
                      <div>
                        <div className="text-xs font-semibold text-white">
                          Inventário de Drivers Instalados ({driverReport.installedDrivers.length})
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          GPU, Chipset, Rede, Áudio, Bluetooth e Armazenamento com versão e data
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {driverReport.installedDrivers.filter((d) => d.isOld).length > 0 && (
                        <span className="text-[10px] font-mono-code px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                          {driverReport.installedDrivers.filter((d) => d.isOld).length} com +2 anos
                        </span>
                      )}
                      {showInstalledDrivers ? (
                        <ChevronUp className="w-4 h-4 text-zinc-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-zinc-400" />
                      )}
                    </div>
                  </button>

                  {showInstalledDrivers && (
                    <div className="border-t border-white/[0.07] p-4 space-y-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {installedCategories.map((cat) => (
                          <button
                            key={cat}
                            onClick={() => setDriverCategoryFilter(cat)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                              driverCategoryFilter === cat
                                ? "bg-white text-black border-white font-semibold"
                                : "bg-white/[0.03] border-white/[0.08] text-zinc-400 hover:text-white"
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>

                      <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.07] bg-[#070709] overflow-hidden">
                        {filteredInstalledDrivers.map((drv, idx) => (
                          <div
                            key={`${drv.deviceName}-${drv.version}-${idx}`}
                            className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-medium text-zinc-100 truncate">
                                  {drv.deviceName}
                                </span>
                                <span className="text-[9.5px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                                  {drv.category}
                                </span>
                              </div>
                              <div className="text-[11px] text-zinc-500">{drv.manufacturer}</div>
                            </div>

                            <div className="flex items-center gap-2.5 font-mono-code text-[11px] tabular-nums shrink-0">
                              <span className="text-zinc-300">{drv.version}</span>
                              <span className="text-zinc-500">{formatBrDate(drv.driverDate)}</span>
                              {drv.isOld && (
                                <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                                  +2 anos
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* ============================================================ */}
      {/* SUB-TAB 2: WINGET APPS UPDATER                               */}
      {/* ============================================================ */}
      {subTab === "apps" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-zinc-400">
              Escaneia softwares instalados via <code className="text-zinc-200">winget</code> e atualiza tudo para a última versão estável.
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={onScan}
                disabled={scanning || isBusy}
                className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${scanning ? "animate-spin" : ""}`} />
                {scanning ? "Verificando..." : "Buscar Atualizações"}
              </button>

              {upgrades.length > 0 && (
                <button
                  onClick={onUpgradeAll}
                  disabled={isBusy}
                  className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5" />
                  Atualizar Tudo ({upgrades.length})
                </button>
              )}
            </div>
          </div>

          {!hasScanned && !scanning ? (
            <SpotlightCard className="rounded-xl p-12 text-center space-y-3">
              <div className="w-11 h-11 rounded-xl bg-white/[0.06] border border-white/[0.1] flex items-center justify-center mx-auto">
                <RefreshCw className="w-5 h-5 text-white" />
              </div>
              <h2 className="text-sm font-semibold text-white">
                Verificar atualizações de aplicativos
              </h2>
              <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
                Escaneia os softwares instalados no Windows via winget e mostra quais versões novas estão disponíveis.
              </p>
              <button
                onClick={onScan}
                className="btn-mono-primary px-4 py-2 rounded-lg text-xs cursor-pointer"
              >
                Escanear Agora
              </button>
            </SpotlightCard>
          ) : scanning ? (
            <div className="mono-card rounded-xl p-12 text-center space-y-3">
              <RefreshCw className="w-6 h-6 text-white animate-spin mx-auto" />
              <p className="text-sm font-medium text-zinc-200">
                Consultando winget upgrade...
              </p>
              <p className="text-xs font-mono-code text-zinc-500">Aguarde alguns segundos</p>
            </div>
          ) : upgrades.length === 0 ? (
            <div className="mono-card rounded-xl p-12 text-center space-y-2">
              <div className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center mx-auto">
                <Check className="w-5 h-5 stroke-[2.5]" />
              </div>
              <h2 className="text-sm font-semibold text-white pt-1">Tudo atualizado</h2>
              <p className="text-xs text-zinc-500">
                Nenhuma atualização pendente encontrada via winget.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {upgrades.map((u) => (
                <SpotlightCard
                  key={u.id}
                  className="rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[13.5px] font-semibold text-white truncate">
                      {u.name}
                    </div>
                    <div className="text-[11px] font-mono-code text-zinc-500">{u.id}</div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2 text-xs font-mono-code tabular-nums">
                      <span className="px-2 py-0.5 rounded bg-white/[0.04] text-zinc-500">
                        {u.currentVersion}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-zinc-500" />
                      <span className="px-2 py-0.5 rounded bg-white/[0.1] border border-white/[0.16] text-white font-semibold">
                        {u.availableVersion}
                      </span>
                    </div>

                    <button
                      onClick={() => onUpgradeOne(u)}
                      disabled={isBusy}
                      className="btn-mono-primary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-40"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Atualizar
                    </button>
                  </div>
                </SpotlightCard>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
