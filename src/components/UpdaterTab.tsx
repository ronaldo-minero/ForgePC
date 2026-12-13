import { ArrowRight, Check, Download, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import {
  applySelfUpdate,
  checkSelfUpdate,
  subscribeSelfUpdateProgress,
} from "../lib/tauriBridge";
import type { SelfUpdateInfo, SelfUpdateProgress, WingetUpgradeItem } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface UpdaterTabProps {
  appVersion: string;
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

export function UpdaterTab({
  appVersion,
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
  const [checkingSelf, setCheckingSelf] = useState(false);
  const [updatingSelf, setUpdatingSelf] = useState(false);
  const [selfProgress, setSelfProgress] = useState<SelfUpdateProgress | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    subscribeSelfUpdateProgress((ev) => setSelfProgress(ev)).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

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
      totalMb: selfUpdate.assetSizeMb || 427,
      stage: "downloading",
    });
    const res = await applySelfUpdate(
      selfUpdate.downloadUrl ?? null,
      selfUpdate.latestVersion,
      selfUpdate.assetSizeMb || 427,
      selfUpdate.usedGhCli
    );
    if (!res.ok) {
      setUpdatingSelf(false);
      onNotify?.("error", res.message);
    }
  };

  return (
    <div className="space-y-6 pb-10 animate-view-enter">
      {/* ForgePC Self-Update Card */}
      <SpotlightCard className="rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Sparkles className="w-4 h-4 text-white shrink-0" />
              <h2 className="text-sm font-semibold text-white">
                ForgePC {appVersion} - Auto-Atualizador (GitHub Releases)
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
                : "Verifica automaticamente na abertura se existe uma nova versão do ForgePC no GitHub."}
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
                {selfProgress.percent}% ({selfProgress.downloadedMb.toFixed(0)} /{" "}
                {selfProgress.totalMb.toFixed(0)} MB)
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

      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <div className="text-[10px] font-mono-code uppercase tracking-[0.18em] text-zinc-500">
            06 // Package Updater
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Atualizador de Aplicativos
          </h1>
          <p className="text-[13px] text-zinc-400">
            Escaneia pacotes instalados via winget e atualiza tudo para a última versão estável.
          </p>
        </div>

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
            Verificar atualizações disponíveis
          </h2>
          <p className="text-xs text-zinc-400 max-w-md mx-auto leading-relaxed">
            Escaneia os softwares instalados no Windows e mostra exatamente quais versões novas estão disponíveis.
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
                <div className="text-[13.5px] font-semibold text-white truncate">{u.name}</div>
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
  );
}
