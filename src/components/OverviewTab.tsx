import {
  ArrowUpRight,
  Check,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  MemoryStick,
  Monitor,
  RefreshCw,
  Usb,
} from "lucide-react";
import { useMemo } from "react";
import { openExternalUrl } from "../lib/tauriBridge";
import type { AppItem, DriverRecommendation, HardwareInfo } from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface OverviewTabProps {
  hardware: HardwareInfo | null;
  loadingHardware: boolean;
  onRescanHardware: () => void;
  onInstallApp: (item: AppItem) => void;
  onRunPreset: (presetId: "essential" | "gamer" | "dev") => void;
  installedIds: Set<string>;
  isBusy: boolean;
}

export function OverviewTab({
  hardware,
  loadingHardware,
  onRescanHardware,
  onInstallApp,
  onRunPreset,
  installedIds,
  isBusy,
}: OverviewTabProps) {
  // Deduplicate noisy USB audio/HID endpoints by brand so the bar stays razor-clean
  const groupedPeripherals = useMemo(() => {
    if (!hardware) return [];
    const map = new Map<string, { brand: string; sample: string; count: number }>();
    for (const p of hardware.peripherals) {
      const existing = map.get(p.brand);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(p.brand, { brand: p.brand, sample: p.deviceName, count: 1 });
      }
    }
    return Array.from(map.values());
  }, [hardware]);

  const handleInstallRec = (rec: DriverRecommendation) => {
    if (rec.sourceType === "url_page" && rec.url) {
      openExternalUrl(rec.url);
      return;
    }
    const appItem: AppItem = {
      id: rec.id,
      name: rec.name,
      description: rec.reason,
      category: "Drivers & Hardware",
      sourceType: rec.sourceType === "url_page" ? "direct" : rec.sourceType,
      wingetId: rec.wingetId,
      githubRepo: rec.githubRepo,
      assetPattern: rec.assetPattern,
      directUrl: rec.url,
      tags: ["hardware"],
    };
    onInstallApp(appItem);
  };

  return (
    <div className="space-y-7 pb-10 animate-view-enter">
      {/* Minimal Editorial Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div className="space-y-1">
          <div className="text-[10px] font-mono-code uppercase tracking-[0.18em] text-zinc-500">
            01 // Hardware Telemetry
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
            Diagnóstico do PC & Drivers
          </h1>
          <p className="text-[13px] text-zinc-400">
            Leitura local de CPU, GPU, placa-mãe e periféricos para baixar apenas o que esta máquina precisa.
          </p>
        </div>

        <button
          onClick={onRescanHardware}
          disabled={loadingHardware}
          className="btn-mono-secondary flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingHardware ? "animate-spin" : ""}`} />
          Reescanear
        </button>
      </div>

      {/* Hardware Bento Grid */}
      {loadingHardware && !hardware ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="mono-card rounded-xl p-4 h-32 animate-pulse" />
          ))}
        </div>
      ) : hardware ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {/* CPU */}
          <SpotlightCard className="rounded-xl p-4 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-zinc-400" />
                CPU
              </span>
              <span className="text-[10px] font-mono-code text-zinc-400 px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.07]">
                {hardware.cpuVendor}
              </span>
            </div>
            <div>
              <div className="text-[14px] font-semibold tracking-[-0.015em] text-white leading-snug line-clamp-2">
                {hardware.cpuName}
              </div>
              <div className="text-[11.5px] font-mono-code text-zinc-500 mt-1.5 tabular-nums">
                {hardware.cpuCores}C / {hardware.cpuThreads}T
              </div>
            </div>
          </SpotlightCard>

          {/* GPU */}
          <SpotlightCard className="rounded-xl p-4 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-zinc-400" />
                GPU
              </span>
              <span className="text-[10px] font-mono-code text-zinc-400 px-1.5 py-0.5 rounded bg-white/[0.05] border border-white/[0.07] tabular-nums">
                {hardware.gpus[0]?.vramGb ? `${hardware.gpus[0].vramGb} GB` : hardware.gpus[0]?.vendor ?? "GPU"}
              </span>
            </div>
            <div>
              <div className="text-[14px] font-semibold tracking-[-0.015em] text-white leading-snug line-clamp-2">
                {hardware.gpus[0]?.name ?? "Não identificada"}
              </div>
              <div className="text-[11px] font-mono-code text-zinc-500 mt-1.5 truncate tabular-nums">
                DRV {hardware.gpus[0]?.driverVersion ?? "N/A"}
              </div>
            </div>
          </SpotlightCard>

          {/* Motherboard & RAM */}
          <SpotlightCard className="rounded-xl p-4 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <MemoryStick className="w-3.5 h-3.5 text-zinc-400" />
                MEMÓRIA & PLACA
              </span>
              <span className="text-[10px] font-mono-code text-white px-1.5 py-0.5 rounded bg-white/[0.09] border border-white/[0.12] tabular-nums">
                {hardware.ramTotalGb} GB
              </span>
            </div>
            <div>
              <div className="text-[14px] font-semibold tracking-[-0.015em] text-white truncate">
                {hardware.motherboardModel}
              </div>
              <div className="text-[11.5px] text-zinc-500 mt-1.5 truncate" title={hardware.motherboardVendor}>
                {hardware.motherboardVendor}
              </div>
            </div>
          </SpotlightCard>

          {/* Storage */}
          <SpotlightCard className="rounded-xl p-4 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono-code uppercase tracking-[0.14em] text-zinc-500 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-zinc-400" />
                DISCOS
              </span>
              <span className="text-[10px] font-mono-code text-zinc-500 tabular-nums">
                WIN #{hardware.osBuild}
              </span>
            </div>
            <div className="space-y-2">
              {hardware.disks.slice(0, 2).map((d) => {
                const usedPct =
                  d.totalGb > 0 ? Math.round(((d.totalGb - d.freeGb) / d.totalGb) * 100) : 0;
                return (
                  <div key={d.drive} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono-code tabular-nums">
                      <span className="text-zinc-200 font-medium">{d.drive}</span>
                      <span className="text-zinc-500">
                        {d.freeGb} / {d.totalGb} GB livres
                      </span>
                    </div>
                    <div className="h-[3px] rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-white/85 transition-all duration-500"
                        style={{ width: `${Math.min(100, usedPct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </SpotlightCard>
        </div>
      ) : null}

      {/* Clean Deduplicated Peripherals Strip */}
      {groupedPeripherals.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.07]">
          <span className="text-[10.5px] font-mono-code uppercase tracking-wider text-zinc-500 flex items-center gap-1.5 mr-2">
            <Usb className="w-3.5 h-3.5 text-zinc-400" />
            Periféricos
          </span>
          {groupedPeripherals.map((item) => (
            <div
              key={item.brand}
              title={item.sample}
              className="flex items-center gap-2 px-2.5 py-1 rounded-md bg-white/[0.04] border border-white/[0.08] text-xs"
            >
              <span className="font-semibold text-white">{item.brand}</span>
              <span className="text-[10.5px] font-mono-code text-zinc-500 tabular-nums">
                {item.count > 1 ? `${item.count} endpoints` : "conectado"}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Hardware Recommendations — Clean Vertical Card Architecture */}
      <section className="space-y-3.5">
        <div className="flex items-baseline justify-between">
          <div>
            <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-white">
              Drivers & Runtimes recomendados
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Selecionados automaticamente com base nos componentes encontrados acima.
            </p>
          </div>
          <span className="text-[11px] font-mono-code text-zinc-500 tabular-nums">
            {hardware?.recommendations.length ?? 0} itens
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {(hardware?.recommendations ?? []).map((rec) => {
            const normalizedRecKey = rec.id.replace(/^rec-/, "").toLowerCase();
            const installed =
              installedIds.has(normalizedRecKey) ||
              (rec.wingetId ? installedIds.has(rec.wingetId.toLowerCase()) : false);
            return (
              <SpotlightCard
                key={rec.id}
                className="rounded-xl p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono-code uppercase tracking-[0.12em] text-zinc-500">
                      {rec.category}
                    </span>
                    {installed && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.14] text-[10px] font-mono-code text-zinc-200">
                        <Check className="w-2.5 h-2.5" />
                        Instalado
                      </span>
                    )}
                  </div>
                  <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-white leading-snug">
                    {rec.name}
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2">
                    {rec.reason}
                  </p>
                </div>

                <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-mono-code text-zinc-600 truncate">
                    {rec.wingetId
                      ? rec.wingetId
                      : rec.githubRepo
                        ? rec.githubRepo
                        : "site oficial"}
                  </span>
                  <button
                    onClick={() => handleInstallRec(rec)}
                    disabled={isBusy && rec.sourceType !== "url_page"}
                    className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] cursor-pointer disabled:opacity-40 ${
                      rec.sourceType === "url_page"
                        ? "btn-mono-secondary font-medium"
                        : "btn-mono-primary"
                    }`}
                  >
                    {rec.sourceType === "url_page" ? (
                      <>
                        <ExternalLink className="w-3 h-3" />
                        Abrir site
                      </>
                    ) : (
                      <>
                        <Download className="w-3 h-3" />
                        {installed ? "Reinstalar" : "Baixar última"}
                      </>
                    )}
                  </button>
                </div>
              </SpotlightCard>
            );
          })}
        </div>
      </section>

      {/* Quick Presets */}
      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-white">
          Perfis rápidos pós-formatação
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {[
            {
              num: "01",
              id: "essential" as const,
              title: "Setup Essencial",
              desc: "Brave, Discord, WinRAR, Google Drive, Spotify e Visual C++.",
            },
            {
              num: "02",
              id: "gamer" as const,
              title: "Kit Jogos",
              desc: "Steam, Epic, FiveM, Rockstar, EA App, CurseForge, Medal e Discord.",
            },
            {
              num: "03",
              id: "dev" as const,
              title: "Kit Programação",
              desc: "Antigravity, VS Code, Git Bash, GitHub Desktop, Node.js, MySQL, HeidiSQL e XAMPP.",
            },
          ].map((preset) => (
            <SpotlightCard
              key={preset.id}
              onClick={() => onRunPreset(preset.id)}
              className="rounded-xl p-4 cursor-pointer group flex flex-col justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-mono-code text-zinc-500">
                    {preset.num}
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-zinc-500 group-hover:text-white group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all" />
                </div>
                <h3 className="text-sm font-semibold text-white">{preset.title}</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">{preset.desc}</p>
              </div>
              <div className="text-[11px] font-medium text-zinc-400 group-hover:text-white transition-colors">
                Selecionar pacote + drivers do PC
              </div>
            </SpotlightCard>
          ))}
        </div>
      </section>
    </div>
  );
}
