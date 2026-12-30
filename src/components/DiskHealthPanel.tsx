import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Eye,
  EyeOff,
  Flame,
  HardDrive,
  HeartPulse,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import {
  buildCrystalDiskTextReport,
  filterAndSortSmartAttributes,
  formatDataVolumeGb,
  formatPowerCycles,
  formatPowerOnHours,
  formatRawValue,
  formatRotationRate,
  getSmartStatusStyle,
  maskSerial,
  type SmartFilterMode,
  type SmartRawFormat,
} from "../lib/diskHealth";
import { getDiskHealthReport, relaunchAsAdmin } from "../lib/tauriBridge";
import type { DiskHealthScanResult, DiskSmartReport } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface DiskHealthPanelProps {
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
  /** Optional externally provided report (e.g. for SSR tests or shared state). */
  initialReport?: DiskHealthScanResult | null;
}

function sourceLabel(src: string): string {
  switch (src) {
    case "nvme_ioctl":
      return "NVMe Nativo (IOCTL)";
    case "ata_smart_ioctl":
      return "ATA S.M.A.R.T. Nativo";
    case "ata_passthrough":
      return "ATA Pass-Through";
    case "sat_passthrough":
      return "SAT Pass-Through (USB/SATA)";
    case "wmi_smart":
      return "WMI S.M.A.R.T.";
    case "storage_reliability":
      return "Windows Storage Reliability";
    default:
      return "Leitura Básica";
  }
}

export function DiskHealthPanel({ onNotify, initialReport = null }: DiskHealthPanelProps) {
  const [report, setReport] = useState<DiskHealthScanResult | null>(initialReport);
  const [loading, setLoading] = useState(!initialReport);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  const [filterMode, setFilterMode] = useState<SmartFilterMode>("all");
  const [rawFormat, setRawFormat] = useState<SmartRawFormat>("dec");
  const [issuesFirst, setIssuesFirst] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [hideSerial, setHideSerial] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const tableCaptionId = useId();

  const scanNow = useCallback(
    async (quiet = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await getDiskHealthReport();
        setReport(res);
        setSelectedIndex((cur) => {
          if (res.disks.length === 0) return 0;
          if (cur < res.disks.length) return cur;
          return 0;
        });
        if (!quiet && onNotify) {
          if (res.totalBadSensors > 0) {
            onNotify(
              "error",
              `S.M.A.R.T.: ${res.totalBadSensors} sensor(es) crítico(s) detectado(s)!`
            );
          } else if (res.totalCautionSensors > 0) {
            onNotify(
              "info",
              `S.M.A.R.T.: ${res.totalCautionSensors} sensor(es) em alerta encontrado(s).`
            );
          } else {
            onNotify("success", `S.M.A.R.T. atualizado (${res.disks.length} disco(s)).`);
          }
        }
      } catch (e) {
        const msg = String(e);
        setError(msg);
        onNotify?.("error", `Falha ao ler S.M.A.R.T.: ${msg}`);
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (initialReport) return;
    scanNow(true);
  }, [initialReport, scanNow]);

  const activeDisk: DiskSmartReport | null = useMemo(() => {
    if (!report || report.disks.length === 0) return null;
    return report.disks[selectedIndex] ?? report.disks[0] ?? null;
  }, [report, selectedIndex]);

  const filteredAttributes = useMemo(() => {
    if (!activeDisk) return [];
    return filterAndSortSmartAttributes(activeDisk.attributes, {
      mode: filterMode,
      query: searchQuery,
      issuesFirst,
    });
  }, [activeDisk, filterMode, searchQuery, issuesFirst]);

  const issueAttributes = useMemo(() => {
    if (!activeDisk) return [];
    return activeDisk.attributes.filter((a) => a.status === "bad" || a.status === "caution");
  }, [activeDisk]);

  const handleCopyReport = async () => {
    if (!activeDisk) return;
    try {
      const txt = buildCrystalDiskTextReport(activeDisk, hideSerial);
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      onNotify?.("info", `Relatório S.M.A.R.T. de ${activeDisk.model} copiado.`);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify?.("error", "Não foi possível copiar o relatório.");
    }
  };

  if (loading && !report) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2].map((n) => (
            <div key={n} className="mono-card rounded-xl p-4 h-24 animate-pulse" />
          ))}
        </div>
        <div className="mono-card rounded-xl p-5 h-64 animate-pulse" />
      </div>
    );
  }

  if (error && !report) {
    return (
      <SpotlightCard className="rounded-xl p-6 text-center space-y-3">
        <AlertTriangle className="w-7 h-7 text-amber-300 mx-auto" />
        <div className="text-sm font-semibold text-white">
          Não foi possível ler os sensores S.M.A.R.T.
        </div>
        <p className="text-xs text-zinc-400 max-w-md mx-auto">{error}</p>
        <button
          type="button"
          onClick={() => scanNow(false)}
          className="btn-mono-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Tentar novamente
        </button>
      </SpotlightCard>
    );
  }

  if (!report || report.disks.length === 0 || !activeDisk) {
    return (
      <SpotlightCard className="rounded-xl p-6 text-center space-y-2">
        <HardDrive className="w-6 h-6 text-zinc-500 mx-auto" />
        <div className="text-sm font-medium text-zinc-300">
          Nenhum disco físico detectado.
        </div>
      </SpotlightCard>
    );
  }

  const healthStyle = getSmartStatusStyle(activeDisk.healthStatus);
  const tempStyle = getSmartStatusStyle(activeDisk.tempStatus);
  const totalIssues = activeDisk.badCount + activeDisk.cautionCount;
  const hasAnyAdminNeeded = report.disks.some((d) => d.requiresAdminForSmart);

  return (
    <div className="space-y-4 animate-view-enter">
      {/* Top CrystalDisk-style Drive Switcher Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-mono-code text-zinc-400">
          <HeartPulse className="w-3.5 h-3.5 text-zinc-300" />
          <span>
            {report.disks.length} disco{report.disks.length === 1 ? "" : "s"} físico
            {report.disks.length === 1 ? "" : "s"} · atualizado às {report.scannedAt}
          </span>
          {report.totalBadSensors > 0 && (
            <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-400/40 text-rose-300 font-semibold">
              {report.totalBadSensors} crítico(s)
            </span>
          )}
          {report.totalCautionSensors > 0 && (
            <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 font-semibold">
              {report.totalCautionSensors} alerta(s)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hasAnyAdminNeeded && !report.isAdmin && (
            <button
              type="button"
              onClick={() => void relaunchAsAdmin()}
              className="btn-mono-primary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] cursor-pointer"
              title="Reabrir ForgePC como Administrador para ler S.M.A.R.T. de todos os discos SATA/HDD"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              Admin para S.M.A.R.T. SATA
            </button>
          )}
          <button
            type="button"
            onClick={handleCopyReport}
            className="btn-mono-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-medium cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? "Copiado" : "Copiar Relatório"}
          </button>
          <button
            type="button"
            onClick={() => scanNow(false)}
            disabled={loading}
            className="btn-mono-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-medium cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Reescanear
          </button>
        </div>
      </div>

      {/* Physical Drive Tabs (CrystalDiskInfo top bar) */}
      <div
        role="tablist"
        aria-label="Selecionar disco físico para diagnóstico S.M.A.R.T."
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5"
      >
        {report.disks.map((d, idx) => {
          const isSelected = idx === selectedIndex;
          const st = getSmartStatusStyle(d.healthStatus);
          const dIssues = d.badCount + d.cautionCount;
          const letters = d.driveLetters.length > 0 ? d.driveLetters.join(" ") : `#${d.deviceIndex}`;
          return (
            <button
              key={`${d.devicePath}-${d.deviceIndex}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => {
                setSelectedIndex(idx);
                setFilterMode("all");
                setSearchQuery("");
              }}
              className={`rounded-xl p-3.5 text-left transition-all cursor-pointer border ${
                isSelected
                  ? "bg-white/[0.08] border-white/30 shadow-[0_0_24px_rgba(255,255,255,0.06)]"
                  : "bg-[#0A0A0C] border-white/[0.08] hover:border-white/20 hover:bg-white/[0.03]"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${st.dotClass}`} />
                    <span className="text-xs font-mono-code font-bold text-white">{letters}</span>
                    <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.09] text-zinc-300">
                      {d.mediaType}
                    </span>
                    <span className="text-[10px] font-mono-code text-zinc-500 tabular-nums">
                      {d.sizeGb.toFixed(0)} GB
                    </span>
                  </div>
                  <div className="text-[13px] font-semibold text-white truncate mt-1" title={d.model}>
                    {d.model}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className={`text-sm font-mono-code font-bold tabular-nums ${st.textClass}`}>
                    {d.healthPercent != null ? `${d.healthPercent}%` : st.label}
                  </div>
                  <div className="text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                    {d.temperatureC != null ? `${d.temperatureC} °C` : "-- °C"}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 text-[10.5px] font-mono-code text-zinc-400 tabular-nums">
                <span className="truncate">
                  {d.powerOnCount != null ? `${d.powerOnCount.toLocaleString("pt-BR")} ciclos` : "Ciclos: N/D"}
                  {" · "}
                  {d.powerOnHours != null ? `${d.powerOnHours.toLocaleString("pt-BR")} h` : "Horas: N/D"}
                </span>
                {dIssues > 0 ? (
                  <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[9.5px] font-semibold ${st.badgeClass}`}>
                    {dIssues} sensor{dIssues > 1 ? "es" : ""}
                  </span>
                ) : d.requiresAdminForSmart ? (
                  <span className="shrink-0 text-[9.5px] text-amber-300/90">Requer Admin</span>
                ) : (
                  <span className="shrink-0 text-[9.5px] text-emerald-300/80">OK</span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Drive Main Dashboard (CrystalDiskInfo Hero Card) */}
      <SpotlightCard active className="rounded-xl p-4 sm:p-5 space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Big CrystalDiskInfo Health Status + Temperature Tiles */}
          <div className="lg:col-span-4 grid grid-cols-2 lg:grid-cols-1 gap-3">
            {/* Health % Box */}
            <div className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${healthStyle.badgeClass}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] opacity-80">
                  Estado de Saúde
                </span>
                {activeDisk.healthStatus === "bad" ? (
                  <AlertOctagon className="w-4 h-4 shrink-0" />
                ) : activeDisk.healthStatus === "caution" ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                )}
              </div>

              <div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold tracking-[-0.03em] text-white">
                    {activeDisk.healthLabel}
                  </span>
                  {activeDisk.healthPercent != null && (
                    <span className="text-2xl font-mono-code font-bold tabular-nums">
                      {activeDisk.healthPercent}%
                    </span>
                  )}
                </div>
                {activeDisk.percentageUsed != null && (
                  <div className="text-[11px] font-mono-code opacity-80 mt-0.5 tabular-nums">
                    Desgaste NAND: {activeDisk.percentageUsed}% usado
                  </div>
                )}
              </div>

              {activeDisk.healthPercent != null && (
                <progress
                  className="forge-health-progress"
                  value={activeDisk.healthPercent}
                  max={100}
                  aria-label={`Saúde do disco ${activeDisk.model}: ${activeDisk.healthPercent}%`}
                  style={{ "--health-bar-fill": healthStyle.barColor } as CSSProperties}
                />
              )}
            </div>

            {/* Temperature Box */}
            <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-4 flex items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                  <Thermometer className="w-3.5 h-3.5 text-zinc-400" />
                  Temperatura
                </div>
                <div className={`text-2xl font-mono-code font-bold tabular-nums ${activeDisk.temperatureC != null ? tempStyle.textClass : "text-zinc-400"}`}>
                  {activeDisk.temperatureC != null ? `${activeDisk.temperatureC} °C` : "N/D"}
                </div>
                <div className="text-[10.5px] font-mono-code text-zinc-500">
                  {activeDisk.temperatureC == null
                    ? "Sensor térmico não reportado"
                    : activeDisk.tempStatus === "bad"
                      ? "Temperatura crítica!"
                      : activeDisk.tempStatus === "caution"
                        ? "Temperatura elevada"
                        : "Temperatura normal"}
                </div>
              </div>
              <Flame
                className={`w-7 h-7 shrink-0 ${
                  activeDisk.tempStatus === "bad"
                    ? "text-rose-400"
                    : activeDisk.tempStatus === "caution"
                      ? "text-amber-400"
                      : "text-zinc-600"
                }`}
              />
            </div>
          </div>

          {/* Right: Cycles, Power-On Hours, Reads/Writes & Full Hardware Specs */}
          <div className="lg:col-span-8 space-y-3">
            {/* Primary 4 CrystalDiskInfo Counters */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3 space-y-1">
                <div className="text-[10px] font-mono-code uppercase tracking-[0.1em] text-zinc-500 flex items-center gap-1.5">
                  <Power className="w-3 h-3 text-zinc-400" />
                  Ciclos (Ligado)
                </div>
                <div className="text-[15px] font-mono-code font-semibold text-white tabular-nums">
                  {formatPowerCycles(activeDisk.powerOnCount)}
                </div>
                <div className="text-[10px] font-mono-code text-zinc-500 tabular-nums">
                  {activeDisk.startStopCount != null
                    ? `Motor: ${activeDisk.startStopCount.toLocaleString("pt-BR")}`
                    : "Vezes ligado"}
                </div>
              </div>

              <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3 space-y-1">
                <div className="text-[10px] font-mono-code uppercase tracking-[0.1em] text-zinc-500 flex items-center gap-1.5">
                  <Clock className="w-3 h-3 text-zinc-400" />
                  Horas Executadas
                </div>
                <div className="text-[15px] font-mono-code font-semibold text-white tabular-nums leading-tight">
                  {activeDisk.powerOnHours != null
                    ? `${activeDisk.powerOnHours.toLocaleString("pt-BR")} h`
                    : "—"}
                </div>
                <div className="text-[10px] font-mono-code text-zinc-500 truncate tabular-nums">
                  {activeDisk.powerOnHours != null
                    ? formatPowerOnHours(activeDisk.powerOnHours).replace(/^[\d.]+\s*h\s*/, "") || "Tempo ligado"
                    : "Tempo ligado"}
                </div>
              </div>

              <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3 space-y-1">
                <div className="text-[10px] font-mono-code uppercase tracking-[0.1em] text-zinc-500 flex items-center gap-1.5">
                  <Database className="w-3 h-3 text-zinc-400" />
                  Leituras / Escritas
                </div>
                <div className="text-[14px] font-mono-code font-semibold text-white tabular-nums">
                  {activeDisk.totalHostWritesGb != null
                    ? formatDataVolumeGb(activeDisk.totalHostWritesGb)
                    : "—"}
                </div>
                <div className="text-[10px] font-mono-code text-zinc-500 truncate tabular-nums">
                  {activeDisk.totalHostReadsGb != null
                    ? `Lido: ${formatDataVolumeGb(activeDisk.totalHostReadsGb)}`
                    : "Total gravado (TBW)"}
                </div>
              </div>

              <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3 space-y-1">
                <div className="text-[10px] font-mono-code uppercase tracking-[0.1em] text-zinc-500 flex items-center gap-1.5">
                  <Zap className="w-3 h-3 text-zinc-400" />
                  Sensores c/ Erro
                </div>
                <div
                  className={`text-[15px] font-mono-code font-semibold tabular-nums ${
                    activeDisk.badCount > 0
                      ? "text-rose-300"
                      : activeDisk.cautionCount > 0
                        ? "text-amber-300"
                        : "text-emerald-300"
                  }`}
                >
                  {activeDisk.attributes.length > 0 ? totalIssues : "—"}
                </div>
                <div className="text-[10px] font-mono-code text-zinc-500 tabular-nums">
                  {activeDisk.unsafeShutdowns != null
                    ? `Quedas: ${activeDisk.unsafeShutdowns.toLocaleString("pt-BR")}`
                    : `${activeDisk.attributes.length} sensores lidos`}
                </div>
              </div>
            </div>

            {/* Technical Spec Grid (CrystalDiskInfo style) */}
            <div className="rounded-xl bg-[#060608] border border-white/[0.07] p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11.5px]">
              <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.05]">
                <span className="text-zinc-500">Modelo</span>
                <span className="font-mono-code text-white font-medium truncate" title={activeDisk.model}>
                  {activeDisk.model}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.05]">
                <span className="text-zinc-500">Interface</span>
                <span className="font-mono-code text-zinc-200 truncate">{activeDisk.interfaceLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.05]">
                <span className="text-zinc-500">Firmware</span>
                <span className="font-mono-code text-zinc-200">{activeDisk.firmware ?? "—"}</span>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.05]">
                <span className="text-zinc-500">Rotação / Mídia</span>
                <span className="font-mono-code text-zinc-200">
                  {formatRotationRate(activeDisk.rotationRateRpm, activeDisk.mediaType)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.05] sm:border-b-0">
                <span className="text-zinc-500">Nº de Série</span>
                <span className="inline-flex items-center gap-1.5 font-mono-code text-zinc-200 min-w-0">
                  <span className="truncate">{maskSerial(activeDisk.serialNumber, hideSerial)}</span>
                  {activeDisk.serialNumber && (
                    <button
                      type="button"
                      onClick={() => setHideSerial((h) => !h)}
                      title={hideSerial ? "Mostrar número de série" : "Ocultar número de série"}
                      aria-label={hideSerial ? "Mostrar número de série" : "Ocultar número de série"}
                      className="text-zinc-500 hover:text-white cursor-pointer shrink-0"
                    >
                      {hideSerial ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                  )}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 py-1">
                <span className="text-zinc-500">Fonte / Recursos</span>
                <span className="font-mono-code text-zinc-300 truncate" title={sourceLabel(activeDisk.smartSource)}>
                  {activeDisk.features.length > 0
                    ? activeDisk.features.join(", ")
                    : sourceLabel(activeDisk.smartSource)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Admin Elevation Banner when SATA/HDD SMART is blocked by Windows permissions */}
        {activeDisk.requiresAdminForSmart && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-amber-200">
                  Leitura S.M.A.R.T. completa de discos SATA / HDD requer Administrador
                </div>
                <p className="text-[11.5px] text-amber-100/75 leading-relaxed">
                  {activeDisk.smartNote ??
                    "Assim como o CrystalDiskInfo, o Windows bloqueia comandos S.M.A.R.T. diretos em discos SATA/HDD sem elevação. Clique ao lado para reabrir o ForgePC como Administrador."}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void relaunchAsAdmin()}
              className="btn-mono-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Executar como Admin
            </button>
          </div>
        )}

        {/* Abnormal / Failing Sensors Highlight Banner (CrystalDiskInfo Problem Spotlight!) */}
        {!activeDisk.requiresAdminForSmart && (
          totalIssues > 0 || activeDisk.alerts.length > 0 ? (
            <div
              role="alert"
              className={`rounded-xl border p-4 space-y-2.5 ${
                activeDisk.badCount > 0 || activeDisk.healthStatus === "bad"
                  ? "bg-rose-500/10 border-rose-400/35"
                  : "bg-amber-500/10 border-amber-400/35"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {activeDisk.badCount > 0 ? (
                    <AlertOctagon className="w-4 h-4 text-rose-300 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                  )}
                  <span className="text-xs font-semibold text-white">
                    Sensores fora do padrão detectados ({issueAttributes.length || activeDisk.alerts.length})
                  </span>
                </div>
                {issueAttributes.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setFilterMode((cur) => (cur === "issues" ? "all" : "issues"))
                    }
                    className="text-[11px] font-mono-code px-2.5 py-1 rounded-md bg-white/[0.08] hover:bg-white/[0.14] text-white cursor-pointer transition-colors"
                  >
                    {filterMode === "issues"
                      ? "Mostrar todos os sensores"
                      : "Filtrar só sensores com problema"}
                  </button>
                )}
              </div>

              <ul className="space-y-1.5 text-[11.5px] text-zinc-200">
                {activeDisk.alerts.map((msg, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span
                      className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
                        activeDisk.badCount > 0 ? "bg-rose-400" : "bg-amber-400"
                      }`}
                    />
                    <span>{msg}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : activeDisk.attributes.length > 0 ? (
            <div className="rounded-xl bg-emerald-500/[0.07] border border-emerald-400/20 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-emerald-200">
              <span className="inline-flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                Todos os {activeDisk.attributes.length} sensores S.M.A.R.T. deste disco estão normais (0 alertas, 0 erros críticos).
              </span>
              <span className="text-[10.5px] font-mono-code text-emerald-300/75 hidden sm:inline">
                {sourceLabel(activeDisk.smartSource)}
              </span>
            </div>
          ) : null
        )}

        {/* Full CrystalDiskInfo S.M.A.R.T. Sensors Table */}
        {activeDisk.attributes.length > 0 && (
          <div className="space-y-2.5">
            {/* Table Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex items-center rounded-lg bg-[#060608] border border-white/[0.09] p-0.5">
                  <button
                    type="button"
                    onClick={() => setFilterMode("all")}
                    aria-pressed={filterMode === "all"}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                      filterMode === "all"
                        ? "bg-white text-black font-semibold"
                        : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    Todos ({activeDisk.attributes.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode("issues")}
                    aria-pressed={filterMode === "issues"}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                      filterMode === "issues"
                        ? "bg-amber-400 text-black font-semibold"
                        : totalIssues > 0
                          ? "text-amber-300 hover:text-amber-200"
                          : "text-zinc-500 hover:text-zinc-300"
                    }`}
                  >
                    Com Alerta / Erro ({totalIssues})
                  </button>
                </div>

                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#060608] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={issuesFirst}
                    onChange={(e) => setIssuesFirst(e.target.checked)}
                    className="accent-white"
                  />
                  Erros no topo
                </label>

                <div
                  role="group"
                  aria-label="Formato do valor bruto S.M.A.R.T."
                  className="inline-flex items-center rounded-lg bg-[#060608] border border-white/[0.09] p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => setRawFormat("dec")}
                    aria-pressed={rawFormat === "dec"}
                    className={`px-2 py-1 rounded-md text-[10.5px] font-mono-code cursor-pointer transition-colors ${
                      rawFormat === "dec"
                        ? "bg-white/[0.15] text-white font-semibold"
                        : "text-zinc-500 hover:text-zinc-200"
                    }`}
                  >
                    10 DEC
                  </button>
                  <button
                    type="button"
                    onClick={() => setRawFormat("hex")}
                    aria-pressed={rawFormat === "hex"}
                    className={`px-2 py-1 rounded-md text-[10.5px] font-mono-code cursor-pointer transition-colors ${
                      rawFormat === "hex"
                        ? "bg-white/[0.15] text-white font-semibold"
                        : "text-zinc-500 hover:text-zinc-200"
                    }`}
                  >
                    16 HEX
                  </button>
                </div>
              </div>

              <div className="relative flex-1 min-w-[180px] max-w-[260px]">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrar ID ou sensor..."
                  aria-label="Filtrar sensores S.M.A.R.T."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#060608] border border-white/[0.09] text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                />
              </div>
            </div>

            {/* Accessible Scrollable Responsive Table */}
            <div
              tabIndex={0}
              role="region"
              aria-labelledby={tableCaptionId}
              className="smart-table-wrapper rounded-xl border border-white/[0.08] bg-[#060608]"
            >
              <table>
                <caption id={tableCaptionId} className="sr-only">
                  Tabela de atributos e sensores S.M.A.R.T. do disco {activeDisk.model}
                </caption>
                <thead className="bg-[#0D0D10] border-b border-white/[0.08]">
                  <tr className="text-[10px] font-mono-code uppercase tracking-[0.12em] text-zinc-400">
                    <th scope="col" className="text-left py-2.5 px-3 font-semibold border-b border-white/[0.08]">
                      Status
                    </th>
                    <th scope="col" className="text-left py-2.5 px-2.5 font-semibold border-b border-white/[0.08]">
                      ID
                    </th>
                    <th scope="col" className="text-left py-2.5 px-3 font-semibold border-b border-white/[0.08]">
                      Atributo / Sensor S.M.A.R.T.
                    </th>
                    <th scope="col" className="text-right py-2.5 px-2.5 font-semibold border-b border-white/[0.08]">
                      Atual
                    </th>
                    <th scope="col" className="text-right py-2.5 px-2.5 font-semibold border-b border-white/[0.08]">
                      Pior
                    </th>
                    <th scope="col" className="text-right py-2.5 px-2.5 font-semibold border-b border-white/[0.08]">
                      Limite
                    </th>
                    <th scope="col" className="text-right py-2.5 px-3 font-semibold border-b border-white/[0.08]">
                      Valor Bruto ({rawFormat.toUpperCase()})
                    </th>
                    <th scope="col" className="text-right py-2.5 px-3 font-semibold border-b border-white/[0.08]">
                      Leitura
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-[11.5px]">
                  {filteredAttributes.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-xs text-zinc-500">
                        {filterMode === "issues"
                          ? "Nenhum sensor com alerta ou erro neste disco."
                          : "Nenhum sensor corresponde ao filtro digitado."}
                      </td>
                    </tr>
                  ) : (
                    filteredAttributes.map((attr) => {
                      const ast = getSmartStatusStyle(attr.status);
                      return (
                        <tr key={`${attr.id}-${attr.name}`} className={`transition-colors ${ast.rowClass}`}>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 font-mono-code text-[10.5px]">
                              <span
                                className={`w-2.5 h-2.5 rounded-full shrink-0 ${ast.dotClass}`}
                                aria-hidden="true"
                              />
                              <span className={ast.textClass}>{ast.label}</span>
                            </span>
                          </td>
                          <td className="py-2 px-2.5 font-mono-code text-zinc-300 font-semibold whitespace-nowrap">
                            {attr.id}
                          </td>
                          <td className="py-2 px-3">
                            <div className="text-zinc-100 font-medium leading-snug">{attr.name}</div>
                            {attr.issueReason && (
                              <div className={`text-[10.5px] mt-0.5 leading-snug ${ast.textClass}`}>
                                {attr.issueReason}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono-code text-zinc-300 tabular-nums whitespace-nowrap">
                            {attr.current != null ? attr.current : "—"}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono-code text-zinc-400 tabular-nums whitespace-nowrap">
                            {attr.worst != null ? attr.worst : "—"}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono-code text-zinc-500 tabular-nums whitespace-nowrap">
                            {attr.threshold != null ? attr.threshold : "—"}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-code text-zinc-300 tabular-nums whitespace-nowrap">
                            {formatRawValue(attr, rawFormat)}
                          </td>
                          <td className="py-2 px-3 text-right font-mono-code text-white font-medium tabular-nums whitespace-nowrap">
                            {attr.displayValue}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </SpotlightCard>
    </div>
  );
}
