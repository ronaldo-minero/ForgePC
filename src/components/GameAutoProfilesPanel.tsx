import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Gamepad2,
  Monitor,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  COMMON_CLOSE_APP_SUGGESTIONS,
  DEFAULT_GAME_AUTO_PROFILES,
  GAME_LAUNCH_DELAY_MAX,
  GAME_LAUNCH_DELAY_MIN,
  RESOLUTION_PRESETS,
  describeProfileActions,
  resolveEffectiveProfileMode,
} from "../data/gameAutoProfiles";
import {
  applyGameProfileNow,
  dismissPendingGamePrompt,
  listRunningProcessNames,
  restoreActiveGameSession,
  setGameWatcherPaused,
} from "../lib/tauriBridge";
import type {
  GameActivationMode,
  GameAutoProfile,
  GameAutoProfilesConfig,
  GameProfileModeOverride,
  GameWatcherState,
} from "../types";
import { SpotlightCard } from "./SpotlightCard";

interface GameAutoProfilesPanelProps {
  config: GameAutoProfilesConfig;
  watcherState: GameWatcherState;
  onChangeConfig: (next: GameAutoProfilesConfig) => void;
  onWatcherStateChange?: (next: GameWatcherState) => void;
  onNotify?: (kind: "success" | "error" | "info", text: string) => void;
}

const DELAY_PRESETS = [0, 3, 5, 8, 10] as const;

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

function modeLabel(mode: GameProfileModeOverride, globalMode: GameActivationMode): string {
  if (mode === "inherit") {
    return globalMode === "auto" ? "Segue global (Automático)" : "Segue global (Perguntar)";
  }
  if (mode === "ask") return "Sempre perguntar";
  if (mode === "auto") return "Automático";
  return "Só manual";
}

export function GameAutoProfilesPanel({
  config,
  watcherState,
  onChangeConfig,
  onWatcherStateChange,
  onNotify,
}: GameAutoProfilesPanelProps) {
  const [expandedId, setExpandedId] = useState<string | null>(
    config.profiles[0]?.id ?? null
  );
  const [busyProfileId, setBusyProfileId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [togglingPause, setTogglingPause] = useState(false);
  const [showSafetyInfo, setShowSafetyInfo] = useState(false);

  // Picker de processos rodando
  const [runningProcesses, setRunningProcesses] = useState<string[]>([]);
  const [loadingProcesses, setLoadingProcesses] = useState(false);

  // Inputs inline para adicionar .exe / app a fechar no card expandido
  const [newProcInput, setNewProcInput] = useState<Record<string, string>>({});
  const [newCloseInput, setNewCloseInput] = useState<Record<string, string>>({});

  // Modal de novo perfil
  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newExe, setNewExe] = useState("");
  const [newMode, setNewMode] = useState<GameProfileModeOverride>("inherit");
  const [newSwitchRes, setNewSwitchRes] = useState(false);
  const [newResWidth, setNewResWidth] = useState(1568);
  const [newResHeight, setNewResHeight] = useState(1080);
  const [newHighPerf, setNewHighPerf] = useState(true);
  const [newCleanRam, setNewCleanRam] = useState(false);
  const [newRestore, setNewRestore] = useState(true);
  const [newKernelAc, setNewKernelAc] = useState(false);

  const loadRunningProcesses = useCallback(async () => {
    setLoadingProcesses(true);
    try {
      const list = await listRunningProcessNames();
      setRunningProcesses(list);
    } catch {
      setRunningProcesses([]);
    } finally {
      setLoadingProcesses(false);
    }
  }, []);

  useEffect(() => {
    if (showNewModal && runningProcesses.length === 0) {
      void loadRunningProcesses();
    }
  }, [showNewModal, runningProcesses.length, loadRunningProcesses]);

  const updateProfile = (id: string, patch: Partial<GameAutoProfile>) => {
    onChangeConfig({
      ...config,
      profiles: config.profiles.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    });
  };

  const removeProfile = (id: string) => {
    const next = config.profiles.filter((p) => p.id !== id);
    onChangeConfig({ ...config, profiles: next });
    if (expandedId === id) {
      setExpandedId(next[0]?.id ?? null);
    }
    onNotify?.("info", "Perfil de jogo removido.");
  };

  const handleRestoreDefaults = () => {
    const existingIds = new Set(config.profiles.map((p) => p.id));
    const missing = DEFAULT_GAME_AUTO_PROFILES.filter((d) => !existingIds.has(d.id)).map((d) => ({
      ...d,
      processNames: [...d.processNames],
      closeProcesses: [...d.closeProcesses],
    }));
    if (missing.length === 0) {
      onNotify?.("info", "Os perfis padrão (VALORANT e FiveM) já estão na lista.");
      return;
    }
    onChangeConfig({
      ...config,
      profiles: [...missing, ...config.profiles],
    });
    onNotify?.("success", `${missing.length} perfil(is) padrão restaurado(s).`);
  };

  const handleApplyNow = async (profileId: string) => {
    setBusyProfileId(profileId);
    try {
      const res = await applyGameProfileNow(profileId);
      onNotify?.(res.ok ? "success" : "error", res.message);
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setBusyProfileId(null);
    }
  };

  const handleRestoreSession = async () => {
    setRestoring(true);
    try {
      const res = await restoreActiveGameSession();
      onNotify?.(res.ok ? "success" : "error", res.message);
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setRestoring(false);
    }
  };

  const handleTogglePause = async () => {
    setTogglingPause(true);
    try {
      const next = await setGameWatcherPaused(!watcherState.pausedForSession);
      onWatcherStateChange?.(next);
      onNotify?.(
        "info",
        next.pausedForSession
          ? "Auto-Perfis pausado nesta sessão (nenhum jogo será alterado automaticamente)."
          : "Auto-Perfis retomado."
      );
    } catch (e) {
      onNotify?.("error", String(e));
    } finally {
      setTogglingPause(false);
    }
  };

  const handleDismissPrompt = async (profileId: string) => {
    try {
      const next = await dismissPendingGamePrompt(profileId);
      onWatcherStateChange?.(next);
      onNotify?.("info", "Ignorado para esta execução do jogo.");
    } catch (e) {
      onNotify?.("error", String(e));
    }
  };

  const handleCreateProfile = () => {
    const cleanName = newName.trim();
    const exes = newExe
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!cleanName || exes.length === 0) {
      onNotify?.("error", "Informe o nome do jogo e pelo menos um executável (.exe).");
      return;
    }
    const created: GameAutoProfile = {
      id: `auto-custom-${Date.now()}`,
      name: cleanName,
      processNames: exes,
      enabled: true,
      modeOverride: newKernelAc && newMode === "inherit" ? "ask" : newMode,
      switchResolution: newSwitchRes,
      targetWidth: newSwitchRes ? newResWidth : 1568,
      targetHeight: newSwitchRes ? newResHeight : 1080,
      targetHz: null,
      powerPlanHighPerf: newHighPerf,
      cleanRamStandby: newCleanRam,
      closeProcesses: [],
      restoreOnExit: newRestore,
      antiCheatLevel: newKernelAc ? "kernel" : "none",
      antiCheatNote: newKernelAc
        ? "Jogo com anti-cheat em kernel: usa apenas detecção passiva (WTSEnumerateProcessesW, sem OpenProcess) e API nativa de vídeo do Windows. Prefira 'Perguntar antes' ou 'Preparar antes de abrir'."
        : null,
    };
    onChangeConfig({
      ...config,
      profiles: [...config.profiles, created],
    });
    setExpandedId(created.id);
    setNewName("");
    setNewExe("");
    setNewMode("inherit");
    setNewSwitchRes(false);
    setNewHighPerf(true);
    setNewCleanRam(false);
    setNewRestore(true);
    setNewKernelAc(false);
    setShowNewModal(false);
    onNotify?.("success", `Perfil '${created.name}' criado!`);
  };

  const activeSession = watcherState.activeSession ?? null;
  const pendingPrompt = watcherState.pendingPrompt ?? null;

  return (
    <div className="space-y-4">
      {/* Active Session Banner */}
      {activeSession && (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/[0.08] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-400/20 border border-emerald-400/35 text-[10.5px] font-mono-code uppercase text-emerald-200">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-300 animate-pulse" />
                Perfil ativo
              </span>
              <span className="text-sm font-semibold text-white">
                {activeSession.profileName}
              </span>
              <span className="text-[11px] font-mono-code text-zinc-400">
                desde {activeSession.appliedAt}
              </span>
            </div>
            <p className="text-xs text-zinc-300">
              {activeSession.waitingForGame
                ? "Preparado antes de abrir o jogo — assim que você jogar e fechar o jogo, o ForgePC restaura tudo automaticamente."
                : `Jogo em execução (${activeSession.matchedProcess ?? "detectado"}).`}
              {activeSession.appliedResolution && (
                <span className="text-zinc-200 font-mono-code">
                  {" "}
                  · Monitor: {activeSession.appliedResolution}
                  {activeSession.previousWidth && activeSession.previousHeight
                    ? ` (volta para ${activeSession.previousWidth}×${activeSession.previousHeight} @${activeSession.previousHz ?? 60}Hz)`
                    : ""}
                </span>
              )}
              {activeSession.powerPlanChanged && (
                <span className="text-zinc-200"> · Energia: Alto Desempenho</span>
              )}
            </p>
          </div>
          <button
            onClick={handleRestoreSession}
            disabled={restoring}
            className="btn-mono-primary shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${restoring ? "animate-spin" : ""}`} />
            {restoring ? "Restaurando..." : "Restaurar agora"}
          </button>
        </div>
      )}

      {/* Pending Ask-Mode Prompt */}
      {pendingPrompt && !activeSession && (
        <div className="rounded-xl border border-white/25 bg-white/[0.06] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-white text-black font-semibold">
                Jogo detectado
              </span>
              <span className="text-sm font-semibold text-white">
                {pendingPrompt.profileName}
              </span>
              <span className="text-[11px] font-mono-code text-zinc-400">
                ({pendingPrompt.matchedProcess})
              </span>
            </div>
            <p className="text-xs text-zinc-300">
              Deseja aplicar o perfil agora?{" "}
              {pendingPrompt.actionsSummary.length > 0 && (
                <span className="text-zinc-200 font-medium">
                  {pendingPrompt.actionsSummary.join(" · ")}
                </span>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleApplyNow(pendingPrompt.profileId)}
              disabled={busyProfileId !== null}
              className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Aplicar perfil
            </button>
            <button
              onClick={() => handleDismissPrompt(pendingPrompt.profileId)}
              className="btn-mono-secondary px-3 py-2 rounded-lg text-xs cursor-pointer"
            >
              Ignorar desta vez
            </button>
            <button
              onClick={handleTogglePause}
              className="btn-mono-secondary px-3 py-2 rounded-lg text-xs cursor-pointer text-zinc-400 hover:text-white"
            >
              Pausar hoje
            </button>
          </div>
        </div>
      )}

      {/* Master Control Card */}
      <SpotlightCard className="rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <Activity className="w-4 h-4 text-white" />
              <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-white">
                Auto-Perfis por Jogo (Detector Passivo)
              </h2>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono-code uppercase border ${
                  !config.enabled
                    ? "bg-white/[0.04] text-zinc-500 border-white/[0.08]"
                    : watcherState.pausedForSession
                      ? "bg-amber-500/15 text-amber-200 border-amber-400/30"
                      : "bg-emerald-500/15 text-emerald-200 border-emerald-400/30"
                }`}
              >
                {!config.enabled
                  ? "Desligado"
                  : watcherState.pausedForSession
                    ? "Pausado hoje"
                    : config.activationMode === "auto"
                      ? "Armado · Automático"
                      : "Armado · Perguntar antes"}
              </span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Detecta quando um jogo abre para aplicar plano de energia, limpeza leve de RAM ou resolução do monitor, e{" "}
              <strong className="text-zinc-200">restaura tudo ao fechar o jogo</strong>. Começa desligado — você escolhe se prefere confirmar antes, rodar automático ou só preparar manualmente em 1 clique.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {config.enabled && (
              <button
                onClick={handleTogglePause}
                disabled={togglingPause}
                title="Pausa a detecção só até você fechar o ForgePC (sem perder suas configs)"
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  watcherState.pausedForSession
                    ? "bg-white text-black border-white font-semibold"
                    : "btn-mono-secondary"
                }`}
              >
                {watcherState.pausedForSession ? (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Retomar
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5 text-zinc-400" />
                    Pausar hoje
                  </>
                )}
              </button>
            )}

            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#050505] border border-white/[0.09]">
              <span className="text-xs text-zinc-300 font-medium">
                {config.enabled ? "Ligado" : "Desligado"}
              </span>
              <ToggleSwitch
                checked={config.enabled}
                onChange={(enabled) => onChangeConfig({ ...config, enabled })}
                ariaLabel="Ativar monitoramento automático de jogos"
              />
            </div>
          </div>
        </div>

        {/* Mode Selector (Perguntar vs Automático) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, activationMode: "ask" })}
            className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
              config.activationMode === "ask"
                ? "bg-white/[0.08] border-white/35"
                : "bg-[#060608] border-white/[0.07] hover:border-white/[0.16]"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                Perguntar antes (Recomendado)
              </span>
              {config.activationMode === "ask" && (
                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono-code uppercase bg-white text-black font-semibold">
                  Ativo
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-zinc-400 leading-relaxed">
              Quando o jogo abrir, não muda nada sozinho: avisa para você aplicar em 1 clique ou ignorar (ótimo se você só abriu para ver a loja ou conversar).
            </p>
          </button>

          <button
            type="button"
            onClick={() => onChangeConfig({ ...config, activationMode: "auto" })}
            className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
              config.activationMode === "auto"
                ? "bg-white/[0.08] border-white/35"
                : "bg-[#060608] border-white/[0.07] hover:border-white/[0.16]"
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-300" />
                Automático ao abrir
              </span>
              {config.activationMode === "auto" && (
                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono-code uppercase bg-white text-black font-semibold">
                  Ativo
                </span>
              )}
            </div>
            <p className="text-[11.5px] text-zinc-400 leading-relaxed">
              Aplica sozinho os perfis configurados como "Seguir global" ou "Automático" e restaura ao fechar. Jogos com trava individual (como VALORANT) continuam respeitando a escolha própria.
            </p>
          </button>
        </div>

        {/* Fine controls: delay + Windows notifications */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06] text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-zinc-400">Atraso após abrir:</span>
            <div className="flex items-center gap-1">
              {DELAY_PRESETS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() =>
                    onChangeConfig({
                      ...config,
                      launchDelaySecs: Math.min(
                        GAME_LAUNCH_DELAY_MAX,
                        Math.max(GAME_LAUNCH_DELAY_MIN, sec)
                      ),
                    })
                  }
                  className={`px-2 py-1 rounded-md text-[11px] font-mono-code tabular-nums border cursor-pointer transition-colors ${
                    config.launchDelaySecs === sec
                      ? "bg-white text-black border-white font-semibold"
                      : "bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white"
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
              <span>Notificações do Windows</span>
              <ToggleSwitch
                checked={config.notifyWindows}
                onChange={(notifyWindows) =>
                  onChangeConfig({ ...config, notifyWindows })
                }
                ariaLabel="Enviar notificação do Windows ao detectar jogo"
              />
            </label>
          </div>
        </div>

        {/* Anti-Cheat / Vanguard Transparency Strip */}
        <div className="rounded-xl border border-amber-400/20 bg-amber-500/[0.05] px-3.5 py-2.5">
          <button
            type="button"
            onClick={() => setShowSafetyInfo((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
              <ShieldAlert className="w-4 h-4 shrink-0 text-amber-300" />
              <span>
                Compatibilidade com Anti-Cheat (Riot Vanguard / EAC): como funciona e como usar com máxima cautela
              </span>
            </div>
            {showSafetyInfo ? (
              <ChevronUp className="w-4 h-4 text-amber-200/70 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-amber-200/70 shrink-0" />
            )}
          </button>

          {showSafetyInfo && (
            <div className="mt-2.5 pt-2.5 border-t border-amber-400/15 space-y-2 text-[11.5px] text-zinc-300 leading-relaxed">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-lg bg-black/35 border border-white/[0.06] space-y-1">
                  <div className="text-[11px] font-semibold text-emerald-300">
                    O que o ForgePC faz (100% API nativa Ring 3)
                  </div>
                  <ul className="space-y-1 text-zinc-400 list-disc pl-4">
                    <li>
                      Lê nomes de processos via <code className="text-zinc-200">WTSEnumerateProcessesW</code> — <strong className="text-zinc-200">nunca</strong> chama <code className="text-zinc-200">OpenProcess</code> nem acessa memória do jogo.
                    </li>
                    <li>
                      Troca resolução do monitor via <code className="text-zinc-200">ChangeDisplaySettingsEx</code> (mesma API das Configurações de Tela do Windows) — <strong className="text-zinc-200">não</strong> é WinExp e nunca altera estilos da janela do jogo.
                    </li>
                    <li>
                      Troca plano de energia via <code className="text-zinc-200">powercfg</code> e nunca permite encerrar processos do sistema ou anti-cheats (<code className="text-zinc-200">vgc</code>, <code className="text-zinc-200">vgtray</code>, EAC, BattlEye).
                    </li>
                  </ul>
                </div>

                <div className="p-2.5 rounded-lg bg-black/35 border border-white/[0.06] space-y-1">
                  <div className="text-[11px] font-semibold text-amber-300">
                    Cautela específica para VALORANT (Riot Vanguard)
                  </div>
                  <ul className="space-y-1 text-zinc-400 list-disc pl-4">
                    <li>
                      A Riot Games não publica whitelist oficial de utilitários de terceiros — qualquer utilitário externo é sempre "use por sua conta e risco".
                    </li>
                    <li>
                      Para <strong className="text-zinc-200">risco mínimo</strong>: use o botão <strong className="text-zinc-200">Preparar antes de abrir</strong> no card do VALORANT (troca a resolução <em>antes</em> do jogo iniciar e restaura sozinho quando ele fechar, sem mudar o display no meio da partida).
                    </li>
                    <li>
                      Por segurança, o perfil do VALORANT vem travado em <strong className="text-zinc-200">Perguntar antes</strong> e com troca de resolução <strong className="text-zinc-200">desligada</strong> até você optar por ativar.
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </SpotlightCard>

      {/* Profiles Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2 text-[11px] font-mono-code uppercase tracking-[0.16em] text-zinc-500">
          <Gamepad2 className="w-3.5 h-3.5" />
          Perfis Configurados ({config.profiles.length})
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRestoreDefaults}
            className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-zinc-400" />
            Restaurar padrões
          </button>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="btn-mono-primary flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Novo Perfil
          </button>
        </div>
      </div>

      {/* Per-Game Profile Cards */}
      <div className="space-y-3">
        {config.profiles.map((profile) => {
          const isExpanded = expandedId === profile.id;
          const isActive = activeSession?.profileId === profile.id;
          const isRunning = watcherState.runningMatchedProfileId === profile.id;
          const actions = describeProfileActions(profile);
          const effective = resolveEffectiveProfileMode(profile, config.activationMode);
          const isKernelAc = profile.antiCheatLevel === "kernel";
          const procDraft = newProcInput[profile.id] ?? "";
          const closeDraft = newCloseInput[profile.id] ?? "";

          return (
            <SpotlightCard
              key={profile.id}
              className={`rounded-xl p-4 space-y-3 transition-colors ${
                isActive ? "!border-emerald-400/40" : ""
              }`}
            >
              {/* Card Top Row */}
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[14.5px] font-semibold tracking-[-0.015em] text-white">
                      {profile.name}
                    </h3>

                    {isActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-emerald-500/20 text-emerald-200 border border-emerald-400/35">
                        <Check className="w-3 h-3" />
                        {activeSession.waitingForGame ? "Preparado" : "Ativo"}
                      </span>
                    )}

                    {isRunning && !isActive && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-white/15 text-white border border-white/25">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        Rodando agora
                      </span>
                    )}

                    {isKernelAc && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono-code uppercase bg-amber-500/15 text-amber-200 border border-amber-400/25">
                        <ShieldAlert className="w-3 h-3" />
                        Escudo Vanguard
                      </span>
                    )}

                    <span className="px-2 py-0.5 rounded text-[10px] font-mono-code bg-white/[0.04] text-zinc-400 border border-white/[0.08]">
                      {modeLabel(profile.modeOverride, config.activationMode)}
                    </span>
                  </div>

                  {/* Compact action pills + executables */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {actions.length > 0 ? (
                      actions.map((act) => (
                        <span
                          key={act}
                          className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/[0.09] text-zinc-200"
                        >
                          {act}
                        </span>
                      ))
                    ) : (
                      <span className="text-zinc-500">Nenhuma ação marcada neste perfil</span>
                    )}
                    {profile.restoreOnExit && (
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-zinc-400">
                        Restaura ao sair
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono-code text-zinc-500">
                    <span>Processos:</span>
                    {profile.processNames.map((exe) => (
                      <span
                        key={exe}
                        className="px-1.5 py-0.5 rounded bg-[#050505] border border-white/[0.07] text-zinc-400"
                      >
                        {exe}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Right Controls */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isActive ? (
                    <button
                      type="button"
                      onClick={handleRestoreSession}
                      disabled={restoring}
                      className="btn-mono-primary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${restoring ? "animate-spin" : ""}`} />
                      Restaurar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleApplyNow(profile.id)}
                      disabled={busyProfileId !== null || actions.length === 0}
                      title={
                        isRunning
                          ? "Aplicar este perfil agora"
                          : "Aplica antes de abrir o jogo (recomendado para Vanguard) e restaura automaticamente quando você fechar o jogo"
                      }
                      className="btn-mono-secondary flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40"
                    >
                      <Play className="w-3 h-3 fill-current text-zinc-300" />
                      {busyProfileId === profile.id
                        ? "Aplicando..."
                        : isRunning
                          ? "Aplicar agora"
                          : "Preparar antes de abrir"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : profile.id)}
                    className="btn-mono-secondary flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-400" />
                    <span>{isExpanded ? "Recolher" : "Editar"}</span>
                  </button>

                  <ToggleSwitch
                    checked={profile.enabled}
                    onChange={(enabled) => updateProfile(profile.id, { enabled })}
                    ariaLabel={`Ativar monitoramento automático para ${profile.name}`}
                  />

                  <button
                    type="button"
                    onClick={() => removeProfile(profile.id)}
                    title="Remover perfil"
                    className="p-1.5 rounded-lg text-zinc-600 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Expanded Profile Editor */}
              {isExpanded && (
                <div className="pt-3.5 border-t border-white/[0.07] space-y-4 text-xs">
                  {profile.antiCheatNote && (
                    <div className="rounded-lg border border-amber-400/20 bg-amber-500/[0.05] px-3 py-2 text-[11.5px] text-amber-100/90 leading-relaxed flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                      <span>{profile.antiCheatNote}</span>
                    </div>
                  )}

                  {/* Per-game Trigger Mode */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-mono-code uppercase tracking-wider text-zinc-500">
                      Comportamento ao detectar {profile.name}
                    </label>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      {(
                        [
                          { id: "inherit", label: "Seguir modo global" },
                          { id: "ask", label: "Sempre perguntar" },
                          { id: "auto", label: "Automático" },
                          { id: "manual", label: "Só botão manual" },
                        ] as { id: GameProfileModeOverride; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateProfile(profile.id, { modeOverride: opt.id })
                          }
                          className={`px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                            profile.modeOverride === opt.id
                              ? "bg-white text-black border-white font-semibold"
                              : "bg-[#060608] text-zinc-300 border-white/[0.09] hover:border-white/25"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {isKernelAc && effective === "auto" && profile.switchResolution && (
                      <p className="text-[11px] text-amber-300/90">
                        Dica de cautela: com troca de resolução + Automático em jogo com Vanguard, o monitor muda logo após o jogo iniciar. Se preferir zero mudança de tela com o jogo aberto, use "Sempre perguntar" ou "Preparar antes de abrir".
                      </p>
                    )}
                  </div>

                  {/* Actions Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* Resolution Switch */}
                    <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Monitor className="w-4 h-4 text-zinc-400" />
                          <div>
                            <div className="font-medium text-white">
                              Trocar resolução do monitor
                            </div>
                            <div className="text-[11px] text-zinc-500">
                              API nativa do Windows (sem WinExp)
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={profile.switchResolution}
                          onChange={(switchResolution) =>
                            updateProfile(profile.id, {
                              switchResolution,
                              targetWidth: profile.targetWidth ?? 1568,
                              targetHeight: profile.targetHeight ?? 1080,
                            })
                          }
                          ariaLabel={`Trocar resolução para ${profile.name}`}
                        />
                      </div>

                      {profile.switchResolution && (
                        <div className="space-y-2.5 pt-2 border-t border-white/[0.06]">
                          <div className="flex flex-wrap gap-1.5">
                            {RESOLUTION_PRESETS.map((preset) => {
                              const selected =
                                profile.targetWidth === preset.width &&
                                profile.targetHeight === preset.height;
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  onClick={() =>
                                    updateProfile(profile.id, {
                                      targetWidth: preset.width,
                                      targetHeight: preset.height,
                                    })
                                  }
                                  className={`px-2 py-1 rounded-md text-[11px] font-mono-code border cursor-pointer ${
                                    selected
                                      ? "bg-white text-black border-white font-semibold"
                                      : "bg-white/[0.04] text-zinc-300 border-white/[0.08] hover:border-white/25"
                                  }`}
                                >
                                  {preset.width}×{preset.height}
                                </button>
                              );
                            })}
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10.5px] text-zinc-500 mb-1">
                                Largura
                              </label>
                              <input
                                type="number"
                                min={640}
                                max={7680}
                                value={profile.targetWidth ?? 1568}
                                onChange={(e) =>
                                  updateProfile(profile.id, {
                                    targetWidth: Math.max(640, Number(e.target.value) || 1568),
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.12] text-white font-mono-code tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[10.5px] text-zinc-500 mb-1">
                                Altura
                              </label>
                              <input
                                type="number"
                                min={480}
                                max={4320}
                                value={profile.targetHeight ?? 1080}
                                onChange={(e) =>
                                  updateProfile(profile.id, {
                                    targetHeight: Math.max(480, Number(e.target.value) || 1080),
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.12] text-white font-mono-code tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="block text-[10.5px] text-zinc-500 mb-1">
                                Hz (vazio = máx)
                              </label>
                              <input
                                type="number"
                                min={30}
                                max={540}
                                placeholder="Auto"
                                value={profile.targetHz ?? ""}
                                onChange={(e) =>
                                  updateProfile(profile.id, {
                                    targetHz: e.target.value.trim()
                                      ? Math.max(30, Number(e.target.value) || 60)
                                      : null,
                                  })
                                }
                                className="w-full px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.12] text-white font-mono-code tabular-nums"
                              />
                            </div>
                          </div>
                          <p className="text-[10.5px] text-zinc-500">
                            A resolução precisa já existir no monitor/Painel NVIDIA (crie na aba VALORANT se ainda não tiver).
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Performance & Restore Toggles */}
                    <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Zap className="w-4 h-4 text-zinc-400" />
                          <div>
                            <div className="font-medium text-white">
                              Plano de Energia: Alto Desempenho
                            </div>
                            <div className="text-[11px] text-zinc-500">
                              Salva seu plano atual e volta para ele ao fechar
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={profile.powerPlanHighPerf}
                          onChange={(powerPlanHighPerf) =>
                            updateProfile(profile.id, { powerPlanHighPerf })
                          }
                          ariaLabel={`Ativar Alto Desempenho para ${profile.name}`}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                        <div className="flex items-center gap-2">
                          <Sparkles className="w-4 h-4 text-zinc-400" />
                          <div>
                            <div className="font-medium text-white">
                              Limpar cache de RAM (Standby List)
                            </div>
                            <div className="text-[11px] text-zinc-500">
                              Leve e seguro — não toca processos abertos (requer Admin)
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={profile.cleanRamStandby}
                          onChange={(cleanRamStandby) =>
                            updateProfile(profile.id, { cleanRamStandby })
                          }
                          ariaLabel={`Limpar Standby RAM para ${profile.name}`}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                        <div className="flex items-center gap-2">
                          <RotateCcw className="w-4 h-4 text-zinc-400" />
                          <div>
                            <div className="font-medium text-white">
                              Restaurar tudo ao fechar o jogo
                            </div>
                            <div className="text-[11px] text-zinc-500">
                              Espera ~5s após fechar para evitar piscar em reconexões
                            </div>
                          </div>
                        </div>
                        <ToggleSwitch
                          checked={profile.restoreOnExit}
                          onChange={(restoreOnExit) =>
                            updateProfile(profile.id, { restoreOnExit })
                          }
                          ariaLabel={`Restaurar ao sair de ${profile.name}`}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Close Heavy Apps Optional */}
                  <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-white">
                          Fechar apps pesados ao entrar (opcional)
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Processos do Windows, ForgePC e anti-cheats são sempre protegidos e nunca encerrados.
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {COMMON_CLOSE_APP_SUGGESTIONS.map((item) => {
                        const active = profile.closeProcesses.some(
                          (c) => c.toLowerCase() === item.exe.toLowerCase()
                        );
                        return (
                          <button
                            key={item.exe}
                            type="button"
                            onClick={() => {
                              const next = active
                                ? profile.closeProcesses.filter(
                                    (c) => c.toLowerCase() !== item.exe.toLowerCase()
                                  )
                                : [...profile.closeProcesses, item.exe];
                              updateProfile(profile.id, { closeProcesses: next });
                            }}
                            className={`px-2.5 py-1 rounded-md text-[11px] border cursor-pointer transition-colors ${
                              active
                                ? "bg-white text-black border-white font-semibold"
                                : "bg-white/[0.03] text-zinc-400 border-white/[0.08] hover:text-white"
                            }`}
                          >
                            {active ? "✓ " : "+ "}
                            {item.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Custom close process input */}
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        value={closeDraft}
                        onChange={(e) =>
                          setNewCloseInput((prev) => ({
                            ...prev,
                            [profile.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && closeDraft.trim()) {
                            e.preventDefault();
                            const val = closeDraft.trim();
                            if (
                              !profile.closeProcesses.some(
                                (c) => c.toLowerCase() === val.toLowerCase()
                              )
                            ) {
                              updateProfile(profile.id, {
                                closeProcesses: [...profile.closeProcesses, val],
                              });
                            }
                            setNewCloseInput((prev) => ({ ...prev, [profile.id]: "" }));
                          }
                        }}
                        placeholder="Outro app para fechar (ex.: Discord.exe)"
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.1] text-white font-mono-code text-[11.5px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const val = closeDraft.trim();
                          if (!val) return;
                          if (
                            !profile.closeProcesses.some(
                              (c) => c.toLowerCase() === val.toLowerCase()
                            )
                          ) {
                            updateProfile(profile.id, {
                              closeProcesses: [...profile.closeProcesses, val],
                            });
                          }
                          setNewCloseInput((prev) => ({ ...prev, [profile.id]: "" }));
                        }}
                        className="btn-mono-secondary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        Adicionar
                      </button>
                    </div>

                    {profile.closeProcesses.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {profile.closeProcesses.map((exe) => (
                          <span
                            key={exe}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/[0.08] border border-white/[0.14] text-[11px] font-mono-code text-zinc-200"
                          >
                            {exe}
                            <button
                              type="button"
                              onClick={() =>
                                updateProfile(profile.id, {
                                  closeProcesses: profile.closeProcesses.filter((c) => c !== exe),
                                })
                              }
                              className="text-zinc-400 hover:text-white cursor-pointer"
                              aria-label={`Remover ${exe}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Watched Executables Editor */}
                  <div className="rounded-xl bg-[#060608] border border-white/[0.08] p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-white flex items-center gap-1.5">
                          <Cpu className="w-3.5 h-3.5 text-zinc-400" />
                          Executáveis monitorados (aceita curinga *)
                        </div>
                        <div className="text-[11px] text-zinc-500">
                          Ex.: <code className="text-zinc-300">VALORANT-Win64-Shipping.exe</code> ou{" "}
                          <code className="text-zinc-300">FiveM*GTAProcess.exe</code>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {profile.processNames.map((exe) => (
                        <span
                          key={exe}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#050505] border border-white/[0.12] text-[11px] font-mono-code text-zinc-200"
                        >
                          {exe}
                          {profile.processNames.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateProfile(profile.id, {
                                  processNames: profile.processNames.filter((p) => p !== exe),
                                })
                              }
                              className="text-zinc-500 hover:text-white cursor-pointer"
                              aria-label={`Remover executável ${exe}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        value={procDraft}
                        onChange={(e) =>
                          setNewProcInput((prev) => ({
                            ...prev,
                            [profile.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && procDraft.trim()) {
                            e.preventDefault();
                            const val = procDraft.trim();
                            if (
                              !profile.processNames.some(
                                (p) => p.toLowerCase() === val.toLowerCase()
                              )
                            ) {
                              updateProfile(profile.id, {
                                processNames: [...profile.processNames, val],
                              });
                            }
                            setNewProcInput((prev) => ({ ...prev, [profile.id]: "" }));
                          }
                        }}
                        placeholder="Adicionar executável (ex.: cs2.exe)"
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.1] text-white font-mono-code text-[11.5px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const val = procDraft.trim();
                          if (!val) return;
                          if (
                            !profile.processNames.some(
                              (p) => p.toLowerCase() === val.toLowerCase()
                            )
                          ) {
                            updateProfile(profile.id, {
                              processNames: [...profile.processNames, val],
                            });
                          }
                          setNewProcInput((prev) => ({ ...prev, [profile.id]: "" }));
                        }}
                        className="btn-mono-secondary px-3 py-1.5 rounded-lg text-xs cursor-pointer"
                      >
                        Adicionar
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </SpotlightCard>
          );
        })}
      </div>

      {/* New Profile Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#0C0C0E] border border-white/[0.14] p-5 space-y-4 shadow-2xl text-xs max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-white/[0.07] pb-3">
              <h2 className="text-sm font-semibold text-white">Novo Auto-Perfil de Jogo</h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="text-zinc-500 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-zinc-400 mb-1">Nome do jogo *</label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ex.: Counter-Strike 2"
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-zinc-400">
                    Executável (.exe) * — separe múltiplos por vírgula
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadRunningProcesses()}
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingProcesses ? "animate-spin" : ""}`} />
                    Atualizar processos
                  </button>
                </div>
                <input
                  value={newExe}
                  onChange={(e) => setNewExe(e.target.value)}
                  placeholder="Ex.: cs2.exe"
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white font-mono-code"
                />
                {runningProcesses.length > 0 && (
                  <div className="mt-1.5">
                    <select
                      value=""
                      onChange={(e) => {
                        const chosen = e.target.value;
                        if (!chosen) return;
                        setNewExe((prev) =>
                          prev.trim() ? `${prev.trim()}, ${chosen}` : chosen
                        );
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.1] text-zinc-300 font-mono-code text-[11px]"
                    >
                      <option value="">
                        Ou escolha um processo aberto agora ({runningProcesses.length})...
                      </option>
                      {runningProcesses.map((proc) => (
                        <option key={proc} value={proc}>
                          {proc}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-zinc-400 mb-1">Modo de ativação</label>
                <select
                  value={newMode}
                  onChange={(e) => setNewMode(e.target.value as GameProfileModeOverride)}
                  className="w-full px-3 py-2 rounded-lg bg-[#050505] border border-white/[0.12] text-white"
                >
                  <option value="inherit">Seguir modo global</option>
                  <option value="ask">Sempre perguntar antes</option>
                  <option value="auto">Automático ao abrir</option>
                  <option value="manual">Só manual (botão)</option>
                </select>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-white/[0.07]">
                <label className="flex items-center justify-between gap-2 text-zinc-200">
                  <span>Trocar resolução do monitor</span>
                  <ToggleSwitch
                    checked={newSwitchRes}
                    onChange={setNewSwitchRes}
                    ariaLabel="Trocar resolução no novo perfil"
                  />
                </label>

                {newSwitchRes && (
                  <div className="grid grid-cols-2 gap-2 pl-2">
                    <input
                      type="number"
                      min={640}
                      max={7680}
                      value={newResWidth}
                      onChange={(e) => setNewResWidth(Number(e.target.value) || 1568)}
                      placeholder="Largura"
                      className="px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.12] text-white font-mono-code"
                    />
                    <input
                      type="number"
                      min={480}
                      max={4320}
                      value={newResHeight}
                      onChange={(e) => setNewResHeight(Number(e.target.value) || 1080)}
                      placeholder="Altura"
                      className="px-2.5 py-1.5 rounded-lg bg-[#050505] border border-white/[0.12] text-white font-mono-code"
                    />
                  </div>
                )}

                <label className="flex items-center justify-between gap-2 text-zinc-200">
                  <span>Plano de energia: Alto Desempenho</span>
                  <ToggleSwitch
                    checked={newHighPerf}
                    onChange={setNewHighPerf}
                    ariaLabel="Alto Desempenho no novo perfil"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-zinc-200">
                  <span>Limpar cache de RAM (Standby List)</span>
                  <ToggleSwitch
                    checked={newCleanRam}
                    onChange={setNewCleanRam}
                    ariaLabel="Limpar Standby RAM no novo perfil"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-zinc-200">
                  <span>Restaurar tudo ao fechar o jogo</span>
                  <ToggleSwitch
                    checked={newRestore}
                    onChange={setNewRestore}
                    ariaLabel="Restaurar ao sair no novo perfil"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-amber-200/90">
                  <span>Jogo usa anti-cheat em kernel (ex.: Vanguard / FACEIT)</span>
                  <ToggleSwitch
                    checked={newKernelAc}
                    onChange={setNewKernelAc}
                    ariaLabel="Marcar proteção de anti-cheat em kernel"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/[0.07]">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="btn-mono-secondary px-3.5 py-2 rounded-lg text-xs cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleCreateProfile}
                className="btn-mono-primary px-4 py-2 rounded-lg text-xs cursor-pointer"
              >
                Criar Perfil
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
