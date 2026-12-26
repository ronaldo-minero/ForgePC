import {
  AlertTriangle,
  Check,
  FolderSearch,
  Info,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { runQuickCleanup, scanQuickCleanup, scanSpaceHotspots } from "../lib/tauriBridge";
import { formatBytes } from "../lib/treemap";
import type { CleanupItem, SpaceHotspot } from "../types";

interface QuickCleanupPanelProps {
  onNotify: (kind: "success" | "error" | "info", text: string) => void;
  /** Abre a pasta no mapa SpaceSniffer (faz o scan dela). */
  onMapFolder: (path: string) => void;
  /** Chamado depois de liberar espaço, para atualizar a barra dos discos. */
  onFreed: (bytes: number) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  sistema: "Sistema",
  jogos: "Jogos & GPU",
  navegador: "Navegadores",
  apps: "Aplicativos",
  dev: "Desenvolvimento",
};

export function QuickCleanupPanel({ onNotify, onMapFolder, onFreed }: QuickCleanupPanelProps) {
  const [items, setItems] = useState<CleanupItem[] | null>(null);
  const [hotspots, setHotspots] = useState<SpaceHotspot[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  const scan = useCallback(async () => {
    setScanning(true);
    setConfirming(false);
    setHotspots(null);
    // Limpeza rápida aparece primeiro; pastas pesadas chegam depois (são mais lentas).
    scanSpaceHotspots()
      .then(setHotspots)
      .catch(() => setHotspots([]));
    try {
      const res = await scanQuickCleanup();
      setItems(res);
      setChecked(new Set(res.filter((i) => i.risk === "safe").map((i) => i.id)));
    } catch (e) {
      onNotify("error", `Falha ao analisar limpeza rápida: ${String(e)}`);
      setItems([]);
    } finally {
      setScanning(false);
    }
  }, [onNotify]);

  useEffect(() => {
    scan();
  }, [scan]);

  const totalBytes = useMemo(
    () => (items ?? []).reduce((a, i) => a + i.sizeBytes, 0),
    [items]
  );
  const selectedBytes = useMemo(
    () => (items ?? []).filter((i) => checked.has(i.id)).reduce((a, i) => a + i.sizeBytes, 0),
    [items, checked]
  );
  const maxBytes = useMemo(
    () => Math.max(1, ...(items ?? []).map((i) => i.sizeBytes)),
    [items]
  );
  const maxHotspot = useMemo(
    () => Math.max(1, ...(hotspots ?? []).map((h) => h.sizeBytes)),
    [hotspots]
  );

  const toggle = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const doClean = async () => {
    setCleaning(true);
    try {
      const res = await runQuickCleanup(Array.from(checked));
      onNotify(
        res.ok ? (res.partialIds.length ? "info" : "success") : "error",
        res.message
      );
      if (res.freedBytes > 0) onFreed(res.freedBytes);
      setConfirming(false);
      await scan();
    } catch (e) {
      onNotify("error", `Erro na limpeza: ${String(e)}`);
    } finally {
      setCleaning(false);
    }
  };

  const cautionSelected = (items ?? []).some((i) => checked.has(i.id) && i.risk === "caution");

  return (
    <div className="rounded-2xl bg-[#0A0A0C] border border-white/[0.1] overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.07] bg-[#0D0D10]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-amber-400/15 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
            <Zap className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">Limpeza Rápida</h2>
            <p className="text-[11px] text-zinc-500">
              {scanning && !items
                ? "Analisando caches e lixo conhecido..."
                : items && items.length > 0
                  ? `${formatBytes(totalBytes, 1)} recuperáveis em ${items.length} itens — nada fora desta lista é tocado`
                  : "Nada relevante para limpar agora."}
            </p>
          </div>
        </div>
        <button
          onClick={scan}
          disabled={scanning || cleaning}
          className="btn-mono-secondary flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className={`w-3 h-3 ${scanning ? "animate-spin" : ""}`} />
          Reanalisar
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-0">
        {/* Cleanable list */}
        <div className="xl:col-span-7 p-3.5 space-y-2 xl:border-r border-white/[0.07]">
          {scanning && !items ? (
            [1, 2, 3, 4].map((i) => (
              <div key={i} className="h-[54px] rounded-lg bg-white/[0.03] animate-pulse" />
            ))
          ) : items && items.length > 0 ? (
            items.map((item) => {
              const isChecked = checked.has(item.id);
              const pct = Math.max(2, (item.sizeBytes / maxBytes) * 100);
              return (
                <div
                  key={item.id}
                  onClick={() => toggle(item.id)}
                  className={`rounded-lg border p-2.5 cursor-pointer transition-colors ${
                    isChecked
                      ? "bg-white/[0.06] border-white/30"
                      : "bg-white/[0.02] border-white/[0.07] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        isChecked ? "bg-white border-white text-black" : "border-white/25"
                      }`}
                    >
                      {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[12px] font-medium text-zinc-100">{item.label}</span>
                        <span className="text-[9px] font-mono-code uppercase px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-400">
                          {CATEGORY_LABELS[item.category] ?? item.category}
                        </span>
                        {item.risk === "caution" ? (
                          <span className="inline-flex items-center gap-1 text-[9.5px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-400/25">
                            <ShieldAlert className="w-2.5 h-2.5" />
                            Atenção
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[9.5px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                            <ShieldCheck className="w-2.5 h-2.5" />
                            Seguro
                          </span>
                        )}
                        {item.requiresAdmin && (
                          <span className="inline-flex items-center gap-1 text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
                            <Lock className="w-2.5 h-2.5" />
                            Admin
                          </span>
                        )}
                      </div>
                      <div className="text-[10.5px] text-zinc-500 mt-0.5">{item.description}</div>
                      {item.note && (
                        <div
                          className={`text-[10.5px] mt-0.5 flex items-start gap-1 ${
                            item.risk === "caution" ? "text-amber-300/90" : "text-zinc-400"
                          }`}
                        >
                          <Info className="w-3 h-3 shrink-0 mt-px" />
                          {item.note}
                        </div>
                      )}
                    </div>
                    <span className="text-[12px] font-mono-code font-bold tabular-nums text-white shrink-0">
                      {formatBytes(item.sizeBytes, 1)}
                    </span>
                  </div>
                  <div className="mt-2 h-1 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        item.risk === "caution" ? "bg-amber-400/80" : "bg-emerald-400/80"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-xs text-zinc-500 text-center py-8 flex flex-col items-center gap-2">
              <Sparkles className="w-5 h-5 text-emerald-400" />
              Tudo limpo — nenhum cache relevante encontrado.
            </div>
          )}

          {/* Action bar */}
          {items && items.length > 0 && (
            <div className="sticky bottom-0 pt-2">
              {confirming ? (
                <div className="rounded-xl bg-[#111114] border border-white/[0.18] p-3 space-y-2.5">
                  <div className="flex items-start gap-2 text-[11.5px] text-zinc-200">
                    <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-px" />
                    <span>
                      Apagar o conteúdo de <b>{checked.size}</b> item(ns) (~
                      {formatBytes(selectedBytes, 1)}) <b>permanentemente</b>, sem passar pela
                      Lixeira? São caches que os apps recriam sozinhos.
                      {cautionSelected && (
                        <span className="text-amber-300">
                          {" "}
                          Há itens marcados como Atenção — leia as observações acima.
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => setConfirming(false)}
                      disabled={cleaning}
                      className="btn-mono-secondary px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={doClean}
                      disabled={cleaning}
                      className="btn-mono-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {cleaning ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          Limpando...
                        </>
                      ) : (
                        <>
                          <Trash2 className="w-3.5 h-3.5" />
                          Sim, limpar agora
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={() => setConfirming(true)}
                  disabled={checked.size === 0 || scanning}
                  className="btn-mono-primary w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Limpar selecionados
                  {checked.size > 0 && ` (${formatBytes(selectedBytes, 1)})`}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Hotspots */}
        <div className="xl:col-span-5 p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500">
              O que mais pesa no seu PC
            </span>
            <span className="text-[10px] text-zinc-600">clique para mapear</span>
          </div>

          {hotspots === null ? (
            [1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-[40px] rounded-lg bg-white/[0.03] animate-pulse" />
            ))
          ) : hotspots.length === 0 ? (
            <div className="text-xs text-zinc-500 text-center py-6">Nenhuma pasta encontrada.</div>
          ) : (
            hotspots.map((h) => {
              const isFolder = h.kind === "folder";
              const pct = Math.max(2, (h.sizeBytes / maxHotspot) * 100);
              return (
                <button
                  key={h.path}
                  disabled={!isFolder}
                  onClick={() => isFolder && onMapFolder(h.path)}
                  title={h.hint ?? h.path}
                  className={`w-full text-left rounded-lg border p-2 transition-colors ${
                    isFolder
                      ? "bg-white/[0.02] border-white/[0.07] hover:border-white/25 hover:bg-white/[0.05] cursor-pointer"
                      : "bg-white/[0.015] border-dashed border-white/[0.07] cursor-default"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-100 truncate">
                      {isFolder ? (
                        <FolderSearch className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      )}
                      {h.label}
                    </span>
                    <span className="text-[11.5px] font-mono-code font-semibold tabular-nums text-white shrink-0">
                      {formatBytes(h.sizeBytes, 1)}
                    </span>
                  </div>
                  {h.hint && (
                    <div className="text-[10px] text-zinc-500 mt-0.5 truncate">{h.hint}</div>
                  )}
                  <div className="mt-1.5 h-1 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isFolder ? "bg-sky-400/80" : "bg-zinc-500/70"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
