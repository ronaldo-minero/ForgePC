import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileCode2,
  FolderSearch,
  Info,
  Lock,
  Monitor,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  EXCLUDED_PLACEBO_OR_RISKY,
  VERIFIED_OPTIMIZATIONS,
  filterVerifiedOptimizations,
  validateClientIniPath,
} from "../data/verifiedOptimizations";
import {
  applyVerifiedOptimization,
  applyVerifiedOptimizationsBatch,
  getVerifiedOptimizationsStatus,
  openExternalUrl,
  pickIniFile,
  relaunchAsAdmin,
  revertVerifiedIniBackup,
  scanVerifiedIniTargets,
} from "../lib/tauriBridge";
import type {
  HardwareInfo,
  VerifiedIniFileName,
  VerifiedIniTarget,
  VerifiedOptimizationCategory,
  VerifiedOptimizationDef,
  VerifiedOptimizationsStatus,
} from "../types";
import { SpotlightCard } from "./SpotlightCard";
import { TabEyebrow } from "./TabEyebrow";

interface VerifiedOptimizationsTabProps {
  hardware: HardwareInfo | null;
  isAdmin: boolean;
  isBusy: boolean;
  onCreateRestorePoint: () => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

type CategoryFilter = "all" | VerifiedOptimizationCategory;
type StatusFilter = "all" | "active" | "inactive";

const INI_TARGET_FILES: VerifiedIniFileName[] = ["Engine.ini", "Input.ini", "dxvk.conf"];

const VERDICT_BADGE: Record<string, string> = {
  Placebo: "bg-white/[0.06] text-zinc-300 border-white/[0.15]",
  "Degradação Visual": "bg-amber-500/10 text-amber-200 border-amber-400/25",
  "Risco de Estabilidade/Segurança": "bg-red-500/10 text-red-200 border-red-400/25",
};

interface UnrealBundleOption {
  key: string;
  gameName: string;
  platform: string;
  engineIniPath?: string;
  inputIniPath?: string;
}

export function VerifiedOptimizationsTab({
  hardware,
  isAdmin,
  isBusy,
  onCreateRestorePoint,
  onNotify,
}: VerifiedOptimizationsTabProps) {
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [showExcluded, setShowExcluded] = useState(false);

  const [discoveredTargets, setDiscoveredTargets] = useState<VerifiedIniTarget[]>([]);
  const [scanningTargets, setScanningTargets] = useState(false);
  const [selectedUnrealBundleKey, setSelectedUnrealBundleKey] = useState<string>("");

  const [iniPaths, setIniPaths] = useState<Record<VerifiedIniFileName, string>>({
    "Engine.ini": "",
    "Input.ini": "",
    "dxvk.conf": "",
  });
  const [queriedIniPaths, setQueriedIniPaths] = useState<Record<VerifiedIniFileName, string>>({
    "Engine.ini": "",
    "Input.ini": "",
    "dxvk.conf": "",
  });

  const [status, setStatus] = useState<VerifiedOptimizationsStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [runningAction, setRunningAction] = useState(false);

  const detectedVramGb = useMemo(() => {
    const hwVram = hardware?.gpus?.[0]?.vramGb;
    if (typeof hwVram === "number" && hwVram > 0) return hwVram;
    if (typeof status?.detectedVramGb === "number" && status.detectedVramGb > 0) {
      return status.detectedVramGb;
    }
    return null;
  }, [hardware, status]);

  const unrealBundles = useMemo<UnrealBundleOption[]>(() => {
    const map = new Map<string, UnrealBundleOption>();
    for (const target of discoveredTargets) {
      if (target.fileName !== "Engine.ini" && target.fileName !== "Input.ini") continue;
      const key = `${target.gameName}::${target.platform}`;
      const cur = map.get(key) ?? {
        key,
        gameName: target.gameName,
        platform: target.platform,
      };
      if (target.fileName === "Engine.ini") cur.engineIniPath = target.path;
      if (target.fileName === "Input.ini") cur.inputIniPath = target.path;
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [discoveredTargets]);

  const dxvkTargets = useMemo(
    () => discoveredTargets.filter((t) => t.fileName === "dxvk.conf"),
    [discoveredTargets]
  );

  const refreshStatus = useCallback(
    async (pathsOverride?: Record<VerifiedIniFileName, string>) => {
      const targetPaths = pathsOverride ?? iniPaths;
      setLoadingStatus(true);
      try {
        const next = await getVerifiedOptimizationsStatus(targetPaths);
        setStatus(next);
        setQueriedIniPaths({ ...targetPaths });
      } catch (err) {
        onNotify?.("error", `Erro ao verificar status: ${String(err)}`);
      } finally {
        setLoadingStatus(false);
      }
    },
    [iniPaths, onNotify]
  );

  const handleScanIniTargets = useCallback(
    async (autoPopulateIfEmpty = false) => {
      setScanningTargets(true);
      try {
        const found = await scanVerifiedIniTargets();
        setDiscoveredTargets(found);

        if (autoPopulateIfEmpty) {
          const firstEngine = found.find((t) => t.fileName === "Engine.ini");
          const matchingInput = firstEngine
            ? found.find(
                (t) =>
                  t.fileName === "Input.ini" &&
                  t.gameName === firstEngine.gameName &&
                  t.platform === firstEngine.platform
              )
            : found.find((t) => t.fileName === "Input.ini");
          const firstDxvk = found.find((t) => t.fileName === "dxvk.conf");

          const nextPaths: Record<VerifiedIniFileName, string> = {
            "Engine.ini": iniPaths["Engine.ini"] || firstEngine?.path || "",
            "Input.ini": iniPaths["Input.ini"] || matchingInput?.path || "",
            "dxvk.conf": iniPaths["dxvk.conf"] || firstDxvk?.path || "",
          };
          if (firstEngine) {
            setSelectedUnrealBundleKey(`${firstEngine.gameName}::${firstEngine.platform}`);
          }
          setIniPaths(nextPaths);
          await refreshStatus(nextPaths);
        }
      } catch (err) {
        onNotify?.("error", `Falha ao procurar arquivos .ini: ${String(err)}`);
      } finally {
        setScanningTargets(false);
      }
    },
    [iniPaths, onNotify, refreshStatus]
  );

  useEffect(() => {
    void handleScanIniTargets(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getTargetCheck = useCallback(
    (fileName: VerifiedIniFileName) => {
      const raw = iniPaths[fileName] ?? "";
      const trimmed = raw.trim();
      if (!trimmed) {
        return {
          configured: false,
          valid: false,
          error: null as string | null,
          hasBackup: false,
        };
      }
      const clientCheck = validateClientIniPath(trimmed, fileName);
      if (!clientCheck.valid) {
        return {
          configured: true,
          valid: false,
          error: clientCheck.error ?? "Caminho inválido.",
          hasBackup: false,
        };
      }
      const backendEntry = status?.iniTargetsStatus?.[fileName];
      const matchesBackend =
        Boolean(backendEntry) &&
        (queriedIniPaths[fileName]?.trim().toLowerCase() === trimmed.toLowerCase() ||
          backendEntry?.path?.trim().toLowerCase() === trimmed.toLowerCase());
      if (backendEntry && matchesBackend) {
        return {
          configured: true,
          valid: backendEntry.valid,
          error: backendEntry.error ?? null,
          hasBackup: backendEntry.hasBackup,
        };
      }
      return {
        configured: true,
        valid: true,
        error: null as string | null,
        hasBackup: false,
      };
    },
    [iniPaths, queriedIniPaths, status]
  );

  const isItemActive = useCallback(
    (item: VerifiedOptimizationDef) => Boolean(status?.states?.[item.id]),
    [status]
  );

  const isIniTargetMissing = useCallback(
    (item: VerifiedOptimizationDef) => {
      if (item.category !== "ini" || !item.expectedFileName) return false;
      return !getTargetCheck(item.expectedFileName).valid;
    },
    [getTargetCheck]
  );

  const counts = useMemo(() => {
    const windowsCount = VERIFIED_OPTIMIZATIONS.filter((i) => i.category === "windows").length;
    const iniCount = VERIFIED_OPTIMIZATIONS.filter((i) => i.category === "ini").length;
    let activeCount = 0;
    let missingTargetsCount = 0;
    for (const item of VERIFIED_OPTIMIZATIONS) {
      if (isItemActive(item)) activeCount++;
      if (isIniTargetMissing(item)) missingTargetsCount++;
    }
    const inactiveCount = Math.max(0, VERIFIED_OPTIMIZATIONS.length - activeCount);
    return {
      total: VERIFIED_OPTIMIZATIONS.length,
      windows: windowsCount,
      ini: iniCount,
      active: activeCount,
      inactive: inactiveCount,
      missingTargets: missingTargetsCount,
    };
  }, [isIniTargetMissing, isItemActive]);

  const filteredItems = useMemo(() => {
    const byCatAndSearch = filterVerifiedOptimizations(VERIFIED_OPTIMIZATIONS, category, query);
    if (statusFilter === "all") return byCatAndSearch;
    return byCatAndSearch.filter((item) => {
      const active = isItemActive(item);
      return statusFilter === "active" ? active : !active;
    });
  }, [category, isItemActive, query, statusFilter]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedIds(new Set(filteredItems.map((i) => i.id)));
  };

  const handleSelectSafeWindows = () => {
    const safeWin = VERIFIED_OPTIMIZATIONS.filter(
      (i) => i.category === "windows" && i.risk === "Seguro" && (!i.needsAdmin || isAdmin)
    ).map((i) => i.id);
    setSelectedIds(new Set(safeWin));
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleSelectUnrealBundle = async (bundleKey: string) => {
    setSelectedUnrealBundleKey(bundleKey);
    const bundle = unrealBundles.find((b) => b.key === bundleKey);
    if (!bundle) return;
    const nextPaths: Record<VerifiedIniFileName, string> = {
      ...iniPaths,
      "Engine.ini": bundle.engineIniPath ?? "",
      "Input.ini": bundle.inputIniPath ?? "",
    };
    setIniPaths(nextPaths);
    await refreshStatus(nextPaths);
  };

  const handleManualIniChange = (fileName: VerifiedIniFileName, value: string) => {
    const nextPaths = { ...iniPaths, [fileName]: value };
    setIniPaths(nextPaths);
  };

  const handleBrowseIni = async (fileName: VerifiedIniFileName) => {
    const current = iniPaths[fileName]?.trim() || undefined;
    const picked = await pickIniFile(current);
    if (!picked) return;
    const nextPaths = { ...iniPaths, [fileName]: picked };
    setIniPaths(nextPaths);
    await refreshStatus(nextPaths);
  };

  const handleRestoreBackup = async (fileName: VerifiedIniFileName) => {
    const targetPath = iniPaths[fileName]?.trim();
    if (!targetPath) return;
    setRunningAction(true);
    try {
      const res = await revertVerifiedIniBackup(targetPath);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshStatus();
    } catch (err) {
      onNotify?.("error", `Erro ao restaurar backup: ${String(err)}`);
    } finally {
      setRunningAction(false);
    }
  };

  const handleRunSingle = async (item: VerifiedOptimizationDef, revert: boolean) => {
    const iniPath =
      item.category === "ini" && item.expectedFileName
        ? iniPaths[item.expectedFileName]?.trim() || null
        : null;

    if (item.category === "ini") {
      const check = validateClientIniPath(iniPath ?? "", item.expectedFileName);
      if (!check.valid) {
        onNotify?.("error", check.error ?? "Selecione um arquivo alvo válido antes de aplicar.");
        return;
      }
    }

    setRunningAction(true);
    try {
      const res = await applyVerifiedOptimization(item.id, revert, iniPath, detectedVramGb);
      onNotify?.(res.ok ? "success" : "error", res.message);
      await refreshStatus();
    } catch (err) {
      onNotify?.("error", `Falha ao executar ${item.name}: ${String(err)}`);
    } finally {
      setRunningAction(false);
    }
  };

  const handleRunBatch = async (revert: boolean) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    setRunningAction(true);
    try {
      const results = await applyVerifiedOptimizationsBatch(
        ids,
        revert,
        iniPaths,
        detectedVramGb
      );
      const okCount = results.filter((r) => r.ok).length;
      const failList = results.filter((r) => !r.ok);
      if (failList.length === 0) {
        onNotify?.(
          "success",
          `${okCount}/${results.length} otimizações ${revert ? "revertidas" : "aplicadas"} com segurança.`
        );
      } else {
        onNotify?.(
          "error",
          `${okCount}/${results.length} concluídas; ${failList.length} falha(s): ${failList[0].message}`
        );
      }
      await refreshStatus();
    } catch (err) {
      onNotify?.("error", `Erro no lote: ${String(err)}`);
    } finally {
      setRunningAction(false);
    }
  };

  const busyNow = isBusy || runningAction;

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <TabEyebrow tab="verified" />
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
              Ajustes Verificados
            </h1>
            <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] px-2 py-0.5 rounded bg-white/[0.07] border border-white/[0.15] text-zinc-200">
              Zero Placebo · Produção
            </span>
          </div>
          <p className="text-[13px] text-zinc-400 max-w-2xl">
            Otimizações reais de Windows e configurações <span className="font-mono-code text-zinc-300">.ini</span>{" "}
            selecionadas de fóruns técnicos internacionais, sem perda visual nem comprometimento de estabilidade.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshStatus()}
            disabled={loadingStatus || busyNow}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? "animate-spin" : ""}`} />
            Reverificar estado
          </button>
          <button
            type="button"
            onClick={onCreateRestorePoint}
            disabled={busyNow}
            className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
            title="Cria um ponto de restauração do Windows antes de aplicar ajustes"
          >
            <Shield className="w-3.5 h-3.5" />
            Criar ponto de restauração
          </button>
        </div>
      </div>

      {/* Admin Notice */}
      {!isAdmin && (
        <div className="rounded-xl bg-[#0D0D0F] border border-white/[0.14] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-zinc-300">
            <ShieldAlert className="w-4 h-4 text-white shrink-0" />
            <span>
              Sem privilégios de Administrador, ajustes de usuário (<span className="font-mono-code">HKCU</span>) e arquivos{" "}
              <span className="font-mono-code">.ini</span> funcionam normalmente; ajustes marcados com{" "}
              <Lock className="inline w-3 h-3 -mt-0.5" /> Admin ficam bloqueados.
            </span>
          </div>
          <button
            type="button"
            onClick={() => void relaunchAsAdmin()}
            className="btn-mono-primary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
          >
            Reiniciar como Admin
          </button>
        </div>
      )}

      {/* Summary & Batch Controls */}
      <SpotlightCard className="rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2 flex-1 min-w-[240px]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-lg font-semibold text-white tabular-nums font-mono-code">
                {counts.active}
                <span className="text-zinc-500"> / {counts.total}</span>
              </span>
              <span className="text-xs text-zinc-400">otimizações ativas agora</span>
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono-code">
                <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-zinc-200">
                  ATIVO: {counts.active}
                </span>
                <span className="px-2 py-0.5 rounded bg-white/[0.03] border border-white/[0.08] text-zinc-400">
                  INATIVO: {counts.inactive}
                </span>
                {counts.missingTargets > 0 && (
                  <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-400/25 text-amber-200">
                    ALVO AUSENTE: {counts.missingTargets}
                  </span>
                )}
              </div>
            </div>

            <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden max-w-md">
              <div
                className="h-full rounded-full bg-white transition-all duration-500"
                style={{ width: `${(counts.active / Math.max(1, counts.total)) * 100}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono-code text-zinc-500">
              <span>
                Disco do sistema:{" "}
                <strong className="text-zinc-300">
                  {status?.systemDriveIsSsd === true
                    ? "SSD / NVMe confirmado"
                    : status?.systemDriveIsSsd === false
                      ? "HDD (SysMain protegido)"
                      : "Verificando..."}
                </strong>
              </span>
              <span>·</span>
              <span>
                VRAM detectada:{" "}
                <strong className="text-zinc-300">
                  {detectedVramGb ? `${detectedVramGb} GB` : "Padrão seguro (4096 MB)"}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRunBatch(false)}
              disabled={busyNow || selectedIds.size === 0}
              className="btn-mono-primary flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs cursor-pointer disabled:opacity-40"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Aplicar Selecionados ({selectedIds.size})
            </button>
            <button
              type="button"
              onClick={() => void handleRunBatch(true)}
              disabled={busyNow || selectedIds.size === 0}
              className="btn-mono-secondary flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <Undo2 className="w-3.5 h-3.5" />
              Reverter Selecionados ({selectedIds.size})
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleSelectSafeWindows}
              className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
            >
              Selecionar Windows Seguros
            </button>
            <button
              type="button"
              onClick={handleSelectAllVisible}
              className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer"
            >
              Selecionar Visíveis ({filteredItems.length})
            </button>
            <button
              type="button"
              onClick={handleClearSelection}
              disabled={selectedIds.size === 0}
              className="btn-mono-secondary px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40"
            >
              Limpar Seleção
            </button>
          </div>
          <span className="text-[11px] text-zinc-500">
            {selectedIds.size} item(ns) marcado(s) para lote
          </span>
        </div>
      </SpotlightCard>

      {/* .ini Target Panel */}
      <SpotlightCard className="rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <FileCode2 className="w-4 h-4 text-white" />
              <h2 className="text-sm font-semibold text-white">
                Alvos de Configuração (.ini / .conf)
              </h2>
            </div>
            <p className="text-xs text-zinc-400">
              Merge não destrutivo com backup automático <span className="font-mono-code text-zinc-300">.forgepc.bak</span>{" "}
              antes da primeira edição. Arquivos incompatíveis ou inexistentes são bloqueados com segurança.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleScanIniTargets(false)}
            disabled={scanningTargets || busyNow}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            <FolderSearch className={`w-3.5 h-3.5 ${scanningTargets ? "animate-pulse" : ""}`} />
            {scanningTargets ? "Escaneando jogos..." : "Detectar jogos Unreal/DXVK"}
          </button>
        </div>

        {/* Auto-discovered Unreal Engine selector + DXVK selector */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1.5">
            <label
              htmlFor="unreal-bundle-select"
              className="block text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500"
            >
              Jogo Unreal Engine detectado (preenche Engine.ini + Input.ini)
            </label>
            <select
              id="unreal-bundle-select"
              value={selectedUnrealBundleKey}
              onChange={(e) => void handleSelectUnrealBundle(e.target.value)}
              className="w-full rounded-lg bg-[#0B0B0D] border border-white/[0.1] px-3 py-2 text-xs text-white focus:border-white/35 focus:outline-none"
            >
              <option value="">
                {unrealBundles.length > 0
                  ? "Selecione um jogo Unreal detectado..."
                  : "Nenhum Engine.ini / Input.ini detectado automaticamente"}
              </option>
              {unrealBundles.map((bundle) => (
                <option key={bundle.key} value={bundle.key}>
                  {bundle.gameName} — {bundle.platform} (
                  {[bundle.engineIniPath ? "Engine.ini" : null, bundle.inputIniPath ? "Input.ini" : null]
                    .filter(Boolean)
                    .join(" + ")}
                  )
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1.5">
            <label
              htmlFor="dxvk-target-select"
              className="block text-[10.5px] font-mono-code uppercase tracking-[0.14em] text-zinc-500"
            >
              Alvo DXVK detectado (dxvk.conf independente)
            </label>
            <select
              id="dxvk-target-select"
              value={iniPaths["dxvk.conf"]}
              onChange={(e) => {
                const nextPaths = { ...iniPaths, "dxvk.conf": e.target.value };
                setIniPaths(nextPaths);
                void refreshStatus(nextPaths);
              }}
              className="w-full rounded-lg bg-[#0B0B0D] border border-white/[0.1] px-3 py-2 text-xs text-white focus:border-white/35 focus:outline-none"
            >
              <option value="">
                {dxvkTargets.length > 0
                  ? "Selecione um dxvk.conf detectado ou informe abaixo..."
                  : "Nenhum dxvk.conf detectado (use Procurar abaixo)"}
              </option>
              {dxvkTargets.map((target) => (
                <option key={target.path} value={target.path}>
                  {target.gameName} — {target.path}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Individual file paths with validation, browse & .forgepc.bak restore */}
        <div className="space-y-2.5">
          {INI_TARGET_FILES.map((fileName) => {
            const check = getTargetCheck(fileName);
            const value = iniPaths[fileName];
            return (
              <div
                key={fileName}
                className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold font-mono-code text-white">
                      {fileName}
                    </span>
                    {check.valid ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-200 border border-emerald-400/30">
                        <CheckCircle2 className="w-3 h-3" />
                        PRONTO
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-200 border border-amber-400/25">
                        <AlertTriangle className="w-3 h-3" />
                        ALVO AUSENTE
                      </span>
                    )}
                    {check.hasBackup && (
                      <span className="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/[0.15] text-zinc-200">
                        .forgepc.bak disponível
                      </span>
                    )}
                  </div>

                  {check.hasBackup && (
                    <button
                      type="button"
                      onClick={() => void handleRestoreBackup(fileName)}
                      disabled={busyNow}
                      className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer disabled:opacity-40"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restaurar .bak original
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={value}
                    onChange={(e) => handleManualIniChange(fileName, e.target.value)}
                    onBlur={() => void refreshStatus()}
                    placeholder={`Caminho completo para ${fileName}...`}
                    aria-label={`Caminho de ${fileName}`}
                    className="flex-1 min-w-[240px] rounded-lg bg-[#0B0B0D] border border-white/[0.1] px-3 py-1.5 text-xs font-mono-code text-zinc-200 placeholder:text-zinc-600 focus:border-white/35 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleBrowseIni(fileName)}
                    disabled={busyNow}
                    className="btn-mono-secondary px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
                  >
                    Procurar
                  </button>
                </div>

                {check.error && (
                  <p className="text-[11.5px] text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{check.error}</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </SpotlightCard>

      {/* Filters: Category Tabs, Status Filter & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all" as const, label: "Todos", count: counts.total },
              { id: "windows" as const, label: "Windows", count: counts.windows },
              { id: "ini" as const, label: ".ini", count: counts.ini },
            ]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategory(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                category === tab.id
                  ? "bg-white text-black font-semibold"
                  : "bg-white/[0.03] text-zinc-400 border border-white/[0.07] hover:text-white"
              }`}
            >
              {tab.label}
              <span
                className={`text-[10px] font-mono-code ${
                  category === tab.id ? "text-black/60" : "text-zinc-600"
                }`}
              >
                {tab.count}
              </span>
            </button>
          ))}

          <span className="mx-1 h-4 w-px bg-white/[0.1] hidden sm:inline-block" />

          {(
            [
              { id: "all" as const, label: "Todos os estados" },
              { id: "active" as const, label: "Ativos" },
              { id: "inactive" as const, label: "Inativos" },
            ]
          ).map((sf) => (
            <button
              key={sf.id}
              type="button"
              onClick={() => setStatusFilter(sf.id)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                statusFilter === sf.id
                  ? "bg-white/[0.14] text-white border border-white/25"
                  : "bg-transparent text-zinc-500 border border-white/[0.06] hover:text-zinc-300"
              }`}
            >
              {sf.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[240px] max-w-sm">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar ajuste, chave, engine ou fonte..."
            aria-label="Buscar ajustes verificados"
            className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.09] focus:border-white/35 focus:outline-none text-xs text-white placeholder:text-zinc-600"
          />
        </div>
      </div>

      {/* Optimization Cards */}
      <div className="space-y-2.5">
        {filteredItems.length === 0 ? (
          <div className="mono-card rounded-xl p-10 text-center text-xs text-zinc-500">
            Nenhum ajuste encontrado com os filtros atuais.
          </div>
        ) : (
          filteredItems.map((item) => {
            const active = isItemActive(item);
            const selected = selectedIds.has(item.id);
            const expanded = expandedIds.has(item.id);
            const missingTarget = isIniTargetMissing(item);
            const locked = item.needsAdmin && !isAdmin;

            const statusBadge = missingTarget
              ? {
                  label: "ALVO AUSENTE",
                  cls: "bg-amber-500/10 text-amber-200 border-amber-400/25",
                }
              : active
                ? {
                    label: "ATIVO",
                    cls: "bg-white text-black border-white font-semibold",
                  }
                : {
                    label: "INATIVO",
                    cls: "bg-white/[0.04] text-zinc-400 border-white/[0.1]",
                  };

            return (
              <SpotlightCard key={item.id} active={active || selected} className="rounded-xl">
                <div className="p-4 flex items-start gap-3.5">
                  <div className="pt-0.5 shrink-0">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleSelect(item.id)}
                      aria-label={`Selecionar ${item.name}`}
                      className="w-4 h-4 rounded border-white/30 bg-[#0B0B0D] accent-white cursor-pointer"
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-[13.5px] font-semibold tracking-[-0.015em] text-white">
                        {item.name}
                      </h3>
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.12] text-zinc-300">
                        {item.category === "windows" ? (
                          <Monitor className="w-2.5 h-2.5" />
                        ) : (
                          <FileCode2 className="w-2.5 h-2.5" />
                        )}
                        {item.category === "windows"
                          ? "Windows"
                          : `.ini · ${item.expectedFileName ?? "config"}`}
                      </span>
                      <span
                        className={`text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border ${statusBadge.cls}`}
                      >
                        {statusBadge.label}
                      </span>
                      <span
                        className={`text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border ${
                          item.risk === "Seguro"
                            ? "bg-transparent text-zinc-300 border-white/[0.15]"
                            : "bg-transparent text-amber-200 border-amber-400/25"
                        }`}
                      >
                        {item.risk}
                      </span>
                      {item.needsAdmin && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.03] text-zinc-500">
                          <Lock className="w-2.5 h-2.5" />
                          Admin
                        </span>
                      )}
                      {item.needsReboot && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.03] text-zinc-500">
                          <RotateCcw className="w-2.5 h-2.5" />
                          Reiniciar
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-[#070708] border border-white/[0.06] px-3 py-2">
                        <span className="block text-[10px] font-mono-code uppercase tracking-[0.12em] text-zinc-500 mb-0.5">
                          Ganho objetivo
                        </span>
                        <p className="text-zinc-300 leading-relaxed">{item.objectiveGain}</p>
                      </div>
                      <div className="rounded-lg bg-[#070708] border border-white/[0.06] px-3 py-2">
                        <span className="block text-[10px] font-mono-code uppercase tracking-[0.12em] text-zinc-500 mb-0.5">
                          Por que sem perda perceptível
                        </span>
                        <p className="text-zinc-400 leading-relaxed">{item.noLossRationale}</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => toggleExpand(item.id)}
                        className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer transition-colors"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            expanded ? "rotate-180" : ""
                          }`}
                        />
                        {expanded
                          ? "Ocultar detalhes técnicos & fonte"
                          : "Ver detalhes técnicos & fonte"}
                      </button>

                      <a
                        href={item.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          void openExternalUrl(item.sourceUrl);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-mono-code text-zinc-400 hover:text-white transition-colors"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        <span>{item.sourceName}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    {expanded && (
                      <div className="mt-1 rounded-lg bg-[#050506] border border-white/[0.08] p-3.5 space-y-2.5 animate-view-enter">
                        {item.targetHint && (
                          <div className="text-[11px] font-mono-code text-zinc-400">
                            <span className="text-zinc-500">Alvo típico: </span>
                            <span className="text-zinc-200">{item.targetHint}</span>
                          </div>
                        )}
                        <div className="space-y-1">
                          <div className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
                            Mecanismo exato
                          </div>
                          <ul className="space-y-1">
                            {item.mechanism.map((m) => (
                              <li
                                key={m}
                                className="text-[11.5px] font-mono-code text-zinc-300 leading-snug flex gap-2"
                              >
                                <span className="text-zinc-600 select-none">›</span>
                                <span className="break-words min-w-0">{m}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="text-[11.5px] text-zinc-400 pt-1 border-t border-white/[0.06] flex items-start gap-1.5">
                          <Info className="w-3.5 h-3.5 text-zinc-500 shrink-0 mt-0.5" />
                          <span>{item.guardrails}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 flex flex-col items-end gap-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={busyNow || locked || (!active && missingTarget)}
                      onClick={() => void handleRunSingle(item, active)}
                      title={
                        locked
                          ? "Exige o ForgePC como Administrador"
                          : missingTarget && !active
                            ? `Informe um caminho válido para ${item.expectedFileName ?? "o arquivo .ini"}`
                            : active
                              ? "Reverter este ajuste"
                              : "Aplicar este ajuste"
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        active
                          ? "btn-mono-secondary font-medium"
                          : "btn-mono-primary"
                      }`}
                    >
                      {active ? "Reverter" : "Aplicar"}
                    </button>
                  </div>
                </div>
              </SpotlightCard>
            );
          })
        )}
      </div>

      {/* Excluded Placebo / Risky Tweaks Documentation */}
      <SpotlightCard className="rounded-xl p-4 space-y-3">
        <button
          type="button"
          onClick={() => setShowExcluded((v) => !v)}
          aria-expanded={showExcluded}
          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-4 h-4 text-zinc-400 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Por que certos tweaks populares ficaram de fora
              </h2>
              <p className="text-xs text-zinc-500">
                Transparência técnica: ajustes placebo, mitos ou que degradam qualidade visual/segurança foram descartados.
              </p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
              showExcluded ? "rotate-180" : ""
            }`}
          />
        </button>

        {showExcluded && (
          <div className="pt-2 border-t border-white/[0.06] grid grid-cols-1 md:grid-cols-2 gap-2.5 animate-view-enter">
            {EXCLUDED_PLACEBO_OR_RISKY.map((excl) => (
              <div
                key={excl.id}
                className="rounded-lg bg-[#070708] border border-white/[0.08] p-3 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-white">{excl.name}</span>
                  <span
                    className={`text-[10px] font-mono-code uppercase px-1.5 py-0.5 rounded border ${
                      VERDICT_BADGE[excl.verdict] ?? "bg-white/[0.06] text-zinc-300 border-white/[0.15]"
                    }`}
                  >
                    {excl.verdict}
                  </span>
                </div>
                <p className="text-[11.5px] text-zinc-400 leading-relaxed">{excl.reason}</p>
                <a
                  href={excl.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    void openExternalUrl(excl.sourceUrl);
                  }}
                  className="inline-flex items-center gap-1 text-[10.5px] font-mono-code text-zinc-500 hover:text-zinc-200"
                >
                  <span>{excl.sourceName}</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>
            ))}
          </div>
        )}
      </SpotlightCard>
    </div>
  );
}
