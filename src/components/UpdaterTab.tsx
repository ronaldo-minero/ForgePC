import { ArrowRight, Check, Download, RefreshCw } from "lucide-react";
import type { WingetUpgradeItem } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface UpdaterTabProps {
  upgrades: WingetUpgradeItem[];
  scanning: boolean;
  hasScanned: boolean;
  isBusy: boolean;
  onScan: () => void;
  onUpgradeOne: (item: WingetUpgradeItem) => void;
  onUpgradeAll: () => void;
}

export function UpdaterTab({
  upgrades,
  scanning,
  hasScanned,
  isBusy,
  onScan,
  onUpgradeOne,
  onUpgradeAll,
}: UpdaterTabProps) {
  return (
    <div className="space-y-6 pb-10 animate-view-enter">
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
