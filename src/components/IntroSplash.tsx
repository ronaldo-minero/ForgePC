import { ArrowRight, Download, Feather, Package, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import {
  applySelfUpdate,
  checkSelfUpdate,
  getFivemPluginStatus,
  installFivemPlugin,
  relaunchAsAdmin,
  subscribePluginDownloadProgress,
  subscribeSelfUpdateProgress,
} from "../lib/tauriBridge";
import type { PluginDownloadProgress, SelfUpdateInfo, SelfUpdateProgress } from "../types";
import { ForgeSparks } from "./ForgeSparks";

/** Momento (ms) em que o raio "bate" no emblema: flash, onda de choque, tremida e faíscas. */
const STRIKE_AT = 950;
/** Duração total do ato da marca antes da checagem de atualização. */
const BRAND_DURATION = 2900;
const SCRAMBLE_GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&@$";

/** Título que "decodifica" letra por letra, da esquerda para a direita. */
function useScrambleText(text: string, startMs: number, durationMs: number) {
  const [out, setOut] = useState(() => text.replace(/[^ ]/g, " "));
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setOut(text);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const loop = (now: number) => {
      const t = now - t0 - startMs;
      if (t < 0) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const k = Math.min(1, t / durationMs);
      const resolved = Math.floor(k * text.length);
      setOut(
        text
          .split("")
          .map((ch, i) =>
            ch === " " || i < resolved
              ? ch
              : SCRAMBLE_GLYPHS[Math.floor(Math.random() * SCRAMBLE_GLYPHS.length)]
          )
          .join("")
      );
      if (k < 1) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [text, startMs, durationMs]);
  return out;
}

interface IntroSplashProps {
  username: string;
  appVersion: string;
  bootProgress: number;
  bootStatusText: string;
  needsOnboarding: boolean;
  onCompleteOnboarding: () => void;
  onUpdateChecked?: (info: SelfUpdateInfo) => void;
  /** Avisado quando a própria splash começa a aplicar uma atualização. */
  onUpdateAttempted?: () => void;
  /** Abertura curta (~1,3s): usada fora da 1ª abertura do dia / pós-atualização. */
  quick?: boolean;
  onFinish: () => void;
}

type SplashPhase =
  | "brand"
  | "checking"
  | "update_ready"
  | "uptodate"
  | "onboarding"
  | "welcome"
  | "exit";

/**
 * Plays a gentle, modern startup chime using pure Web Audio API.
 */
function playStartupSound(stage: "brand" | "uptodate" | "welcome", strikeMs = STRIKE_AT) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.value = 2500;
    masterFilter.connect(ctx.destination);

    const scheduleTone = (
      freq: number,
      startOffset: number,
      duration: number,
      peakGain: number,
      type: OscillatorType = "sine"
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);

      const t0 = ctx.currentTime + startOffset;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(peakGain, t0 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

      osc.connect(gain);
      gain.connect(masterFilter);

      osc.start(t0);
      osc.stop(t0 + duration + 0.04);
    };

    if (stage === "brand") {
      // Subida discreta enquanto as faíscas convergem
      scheduleTone(196, 0.05, 0.9, 0.018, "sine");
      scheduleTone(293.66, 0.35, 0.6, 0.016, "sine");

      // Impacto do raio (sincronizado com STRIKE_AT): grave descendo + estalo de ruído
      const hit = ctx.currentTime + strikeMs / 1000;
      const boom = ctx.createOscillator();
      const boomGain = ctx.createGain();
      boom.type = "sine";
      boom.frequency.setValueAtTime(140, hit);
      boom.frequency.exponentialRampToValueAtTime(38, hit + 0.45);
      boomGain.gain.setValueAtTime(0.0001, hit);
      boomGain.gain.exponentialRampToValueAtTime(0.16, hit + 0.012);
      boomGain.gain.exponentialRampToValueAtTime(0.0001, hit + 0.55);
      boom.connect(boomGain);
      boomGain.connect(ctx.destination);
      boom.start(hit);
      boom.stop(hit + 0.6);

      const noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.25), ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
      }
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const noiseFilter = ctx.createBiquadFilter();
      noiseFilter.type = "highpass";
      noiseFilter.frequency.value = 1800;
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.05;
      noise.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(ctx.destination);
      noise.start(hit);

      // Acorde brilhante logo após o impacto
      const s = strikeMs / 1000;
      scheduleTone(523.25, s + 0.06, 0.6, 0.04, "sine");
      scheduleTone(659.25, s + 0.14, 0.7, 0.045, "sine");
      scheduleTone(987.77, s + 0.24, 0.95, 0.036, "triangle");
    } else if (stage === "uptodate") {
      scheduleTone(783.99, 0.02, 0.28, 0.026, "sine");
      scheduleTone(1046.5, 0.09, 0.36, 0.028, "sine");
    } else {
      scheduleTone(659.25, 0.02, 0.44, 0.03, "sine");
      scheduleTone(1046.5, 0.08, 0.65, 0.04, "sine");
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, stage === "brand" ? 2600 : 1200);
  } catch {
    // Ignore audio errors if device has no sound output
  }
}

export function IntroSplash({
  username,
  appVersion,
  bootProgress,
  bootStatusText,
  needsOnboarding,
  onCompleteOnboarding,
  onUpdateChecked,
  onUpdateAttempted,
  quick = false,
  onFinish,
}: IntroSplashProps) {
  const strikeAt = quick ? 250 : STRIKE_AT;
  const brandDuration = quick ? 1300 : BRAND_DURATION;
  const [phase, setPhase] = useState<SplashPhase>("brand");
  const [updateInfo, setUpdateInfo] = useState<SelfUpdateInfo | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<SelfUpdateProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateNeedsAdmin, setUpdateNeedsAdmin] = useState(false);
  const [installingPlugin, setInstallingPlugin] = useState(false);
  const [pluginProgress, setPluginProgress] = useState<PluginDownloadProgress | null>(null);
  const [pluginError, setPluginError] = useState<string | null>(null);
  const [phaseProgress, setPhaseProgress] = useState(14);

  // Keep latest callbacks in refs so the main intro timeline NEVER restarts on parent re-renders
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const onUpdateCheckedRef = useRef(onUpdateChecked);
  onUpdateCheckedRef.current = onUpdateChecked;
  const onCompleteOnboardingRef = useRef(onCompleteOnboarding);
  onCompleteOnboardingRef.current = onCompleteOnboarding;
  const needsOnboardingRef = useRef(needsOnboarding);
  needsOnboardingRef.current = needsOnboarding;
  const downloadingRef = useRef(false);
  downloadingRef.current = downloading || installingPlugin;
  const phaseRef = useRef<SplashPhase>("brand");
  phaseRef.current = phase;
  const finishedRef = useRef(false);
  const startedRef = useRef(false);
  const emblemRef = useRef<HTMLDivElement>(null);
  const titleText = useScrambleText("FORGE PC", strikeAt + 120, quick ? 280 : 620);
  const onUpdateAttemptedRef = useRef(onUpdateAttempted);
  onUpdateAttemptedRef.current = onUpdateAttempted;
  const quickRef = useRef(quick);
  quickRef.current = quick;
  // Pular a intro nunca pula a checagem de atualização: só acelera até o resultado.
  const checkDoneRef = useRef(false);
  const skipRequestedRef = useRef(false);
  const skipResolverRef = useRef<(() => void) | null>(null);

  const triggerExit = useCallback(() => {
    if (!checkDoneRef.current) {
      skipRequestedRef.current = true;
      skipResolverRef.current?.();
      return;
    }
    if (
      finishedRef.current ||
      downloadingRef.current ||
      phaseRef.current === "onboarding"
    ) {
      return;
    }
    finishedRef.current = true;
    setPhaseProgress(100);
    setPhase("exit");
    window.setTimeout(() => {
      onFinishRef.current();
    }, 460);
  }, []);

  const goToWelcome = useCallback(() => {
    if (finishedRef.current) return;
    setPhase("welcome");
    setPhaseProgress(92);
    playStartupSound("welcome");
    window.setTimeout(() => {
      if (!finishedRef.current) {
        setPhaseProgress(100);
        finishedRef.current = true;
        setPhase("exit");
        window.setTimeout(() => onFinishRef.current(), 460);
      }
    }, 1950);
  }, []);

  const proceedAfterUpdateCheck = useCallback(async () => {
    if (finishedRef.current) return;
    if (needsOnboardingRef.current) {
      try {
        const st = await getFivemPluginStatus();
        if (!st.installed) {
          setPhase("onboarding");
          setPhaseProgress(82);
          return;
        }
      } catch {
        // Fallback to showing onboarding
        setPhase("onboarding");
        setPhaseProgress(82);
        return;
      }
    }
    goToWelcome();
  }, [goToWelcome]);

  // Subscribe to self-update & plugin download progress
  useEffect(() => {
    let unlistenUpd: (() => void) | undefined;
    let unlistenPlug: (() => void) | undefined;
    subscribeSelfUpdateProgress((ev) => setProgress(ev)).then((fn) => {
      unlistenUpd = fn;
    });
    subscribePluginDownloadProgress((ev) => setPluginProgress(ev)).then((fn) => {
      unlistenPlug = fn;
    });
    return () => {
      if (unlistenUpd) unlistenUpd();
      if (unlistenPlug) unlistenPlug();
    };
  }, []);

  // Main one-shot intro timeline — runs STRICTLY ONCE on mount (zero audio/stage loop!)
  useEffect(() => {
    // Sem trava "startedRef": no StrictMode (dev) o efeito monta, desmonta e monta de novo,
    // e a trava deixava a segunda montagem sem linha do tempo (splash congelada).
    let active = true;
    const timers: number[] = [];
    checkDoneRef.current = false;
    skipRequestedRef.current = false;

    if (!startedRef.current) {
      startedRef.current = true;
      playStartupSound("brand", strikeAt);
    }
    timers.push(window.setTimeout(() => active && setPhaseProgress(36), 350));

    // Check GitHub Releases in parallel right away (Rust já faz retry; teto de 12s para não travar o boot)
    const checkPromise: Promise<SelfUpdateInfo | null> = Promise.race([
      checkSelfUpdate()
        .then((info) => {
          if (active) setUpdateInfo(info);
          // Sempre repassa ao App: se a checagem terminar depois da splash, o App atualiza em segundo plano.
          onUpdateCheckedRef.current?.(info);
          return info;
        })
        .catch(() => null),
      new Promise<null>((resolve) => {
        timers.push(window.setTimeout(() => resolve(null), 12000));
      }),
    ]);

    const brandDone = new Promise<void>((resolve) => {
      skipResolverRef.current = resolve;
      timers.push(window.setTimeout(resolve, brandDuration));
    });

    // Act 1 (BRAND_DURATION ou até o usuário pular) -> Act 2 (Update Check)
    (async () => {
      await brandDone;
      if (!active || finishedRef.current) return;

      if (quickRef.current) {
        // Abertura curta: não mostra "verificando"/"atualizado". Espera no máx. 600ms pela checagem;
        // se ela demorar mais, segue e o App aplica a atualização em segundo plano quando chegar.
        const quickInfo = await Promise.race([
          checkPromise,
          new Promise<null>((r) => timers.push(window.setTimeout(() => r(null), 600))),
        ]);
        if (!active || finishedRef.current) return;
        checkDoneRef.current = true;
        if (quickInfo && quickInfo.updateAvailable) {
          setPhase("update_ready");
          setPhaseProgress(75);
          startUpdateRef.current();
        } else {
          triggerExit();
        }
        return;
      }

      setPhase("checking");
      setPhaseProgress(56);

      const minBeat = new Promise((r) => {
        timers.push(window.setTimeout(r, skipRequestedRef.current ? 0 : 700));
      });
      const [info] = await Promise.all([checkPromise, minBeat]);
      if (!active || finishedRef.current) return;
      checkDoneRef.current = true;

      if (info && info.updateAvailable) {
        // Atualização automática e obrigatória: começa a baixar sem clique.
        setPhase("update_ready");
        setPhaseProgress(75);
        startUpdateRef.current();
      } else if (skipRequestedRef.current) {
        triggerExit();
      } else {
        setPhase("uptodate");
        setPhaseProgress(78);
        playStartupSound("uptodate");
        timers.push(
          window.setTimeout(() => {
            if (active && !finishedRef.current) {
              proceedAfterUpdateCheck();
            }
          }, 1100)
        );
      }
    })();

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === "Escape" || e.key === "Enter" || e.key === " ") &&
        !downloadingRef.current &&
        phaseRef.current !== "onboarding"
      ) {
        triggerExit();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      active = false;
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [proceedAfterUpdateCheck, triggerExit]);

  const handleChooseLiteMode = () => {
    onCompleteOnboardingRef.current();
    goToWelcome();
  };

  const handleChooseInstallFivem = async () => {
    if (installingPlugin) return;
    setInstallingPlugin(true);
    setPluginError(null);
    setPluginProgress({
      pluginId: "fivem-pack",
      percent: 1,
      downloadedMb: 0,
      totalMb: 421.6,
      stage: "downloading",
    });

    const res = await installFivemPlugin();
    if (res.ok) {
      setInstallingPlugin(false);
      onCompleteOnboardingRef.current();
      goToWelcome();
    } else {
      setInstallingPlugin(false);
      setPluginError(res.message);
    }
  };

  const handleDownloadUpdate = async () => {
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloading(true);
    setUpdateError(null);
    setUpdateNeedsAdmin(false);
    setProgress({ percent: 1, downloadedMb: 0, totalMb: 0, stage: "downloading" });

    onUpdateAttemptedRef.current?.();
    const res = await applySelfUpdate();

    if (!res.ok) {
      downloadingRef.current = false;
      setDownloading(false);
      setUpdateError(res.message);
      setUpdateNeedsAdmin(res.detail === "needs_admin");
    }
  };
  const startUpdateRef = useRef(handleDownloadUpdate);
  startUpdateRef.current = handleDownloadUpdate;

  const cleanName = username.trim() || "Usuário";
  const canClickToSkip =
    phase !== "update_ready" && phase !== "onboarding" && !downloading && !installingPlugin;
  const combinedProgress = Math.min(100, Math.max(phaseProgress, Math.round(bootProgress * 0.85)));

  return (
    <div
      onClick={() => {
        if (canClickToSkip) triggerExit();
      }}
      style={{ ["--strike" as string]: `${strikeAt}ms` } as CSSProperties}
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050505] bg-obsidian-grid select-none overflow-hidden ${
        phase === "exit" ? "intro-exit pointer-events-none" : ""
      }`}
    >
      {/* Subtle monochrome studio radial glow */}
      <div
        className="pointer-events-none absolute w-[560px] h-[560px] rounded-full intro-glow"
        style={{
          background:
            "radial-gradient(circle, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.035) 38%, rgba(5,5,5,0) 72%)",
        }}
      />

      {/* Fine top light beam */}
      <div
        className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[480px] h-[1px]"
        style={{
          background:
            "linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)",
        }}
      />

      {/* Minimalist corner frame brackets */}
      <div className="pointer-events-none absolute inset-6">
        <span className="absolute top-0 left-0 w-5 h-5 border-t border-l border-white/25" />
        <span className="absolute top-0 right-0 w-5 h-5 border-t border-r border-white/25" />
        <span className="absolute bottom-0 left-0 w-5 h-5 border-b border-l border-white/25" />
        <span className="absolute bottom-0 right-0 w-5 h-5 border-b border-r border-white/25" />
      </div>

      {/* ACT 1: Forja — faíscas convergem, o raio bate, onda de choque e o título decodifica */}
      {phase === "brand" && (
        <>
          <ForgeSparks targetRef={emblemRef} strikeAt={strikeAt} />
          <div className="pointer-events-none absolute inset-0 z-[6] intro-strike-flash" />

          <div className="relative z-10 flex flex-col items-center text-center px-8 max-w-xl intro-strike-shake">
            <div ref={emblemRef} className="relative mb-6">
              {/* Ondas de choque do impacto */}
              <span className="intro-shockwave" />
              <span className="intro-shockwave intro-shockwave-2" />

              <svg
                width="98"
                height="98"
                viewBox="0 0 96 96"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="relative intro-emblem"
              >
                <circle
                  cx="48"
                  cy="48"
                  r="43"
                  stroke="rgba(255,255,255,0.22)"
                  strokeWidth="1"
                  strokeDasharray="3 6"
                  className="intro-ring-path intro-orbit-slow"
                />
                <path
                  d="M48 10L80.9 29V67L48 86L15.1 67V29L48 10Z"
                  stroke="#FFFFFF"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                  className="intro-hex-path"
                />
                <g className="intro-bolt-strike">
                  <path
                    d="M52 25L34 51H47L44 71L62 45H49L52 25Z"
                    stroke="#FFFFFF"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                    fill="#FFFFFF"
                    className="intro-bolt-path"
                  />
                </g>
              </svg>
            </div>

            <h1
              aria-label="FORGE PC"
              className="intro-title intro-title-shine text-3xl sm:text-4xl font-semibold uppercase tracking-[0.14em]"
            >
              {titleText.split("").map((ch, i) => (
                <span key={i} aria-hidden="true" className="inline-block min-w-[0.42em] text-center">
                  {ch === " " ? "\u00A0" : ch}
                </span>
              ))}
            </h1>

            <div className="intro-line w-44 h-px my-4 bg-gradient-to-r from-transparent via-white/65 to-transparent" />

            <p className="intro-fade-1 text-sm sm:text-[15px] text-zinc-300 leading-relaxed max-w-md">
              Feito para acelerar sua otimização, seus jogos e o seu pós-formatação.
            </p>

            <div className="intro-fade-2 mt-6 flex items-center gap-3">
              <span className="w-6 h-px bg-white/25" />
              <span className="text-[10.5px] font-mono-code uppercase tracking-[0.22em] text-zinc-400">
                Desenvolvido por Ronaldo &amp; Antigravity
              </span>
              <span className="w-6 h-px bg-white/25" />
            </div>
          </div>
        </>
      )}

      {/* ACT 2A: Checking for Updates */}
      {phase === "checking" && (
        <div
          key="checking"
          className="relative z-10 flex flex-col items-center text-center px-8 max-w-md intro-stage-enter"
        >
          <div className="mb-4 relative flex items-center justify-center w-11 h-11">
            <RefreshCw className="w-6 h-6 text-white/90 animate-spin" />
          </div>

          <div className="text-[10.5px] font-mono-code uppercase tracking-[0.22em] text-zinc-500 mb-2">
            Atualização · GitHub Releases
          </div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            Verificando se o ForgePC está atualizado...
          </h2>

          <p className="mt-2.5 text-[11px] font-mono-code text-zinc-500">
            Versão instalada: {appVersion}
          </p>
        </div>
      )}

      {/* ACT 2B: Up to date */}
      {phase === "uptodate" && (
        <div
          key="uptodate"
          className="relative z-10 flex flex-col items-center text-center px-8 max-w-md intro-stage-enter"
        >
          <svg
            width="50"
            height="50"
            viewBox="0 0 52 52"
            fill="none"
            className="mb-4 drop-shadow-[0_0_18px_rgba(255,255,255,0.22)]"
          >
            <circle cx="26" cy="26" r="23" stroke="rgba(255,255,255,0.24)" strokeWidth="1.2" />
            <path
              d="M16 26.5L23 33.5L36.5 19.5"
              stroke="#FFFFFF"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="intro-check-path"
            />
          </svg>

          <div className="text-[10.5px] font-mono-code uppercase tracking-[0.22em] text-zinc-400 mb-1.5">
            {updateInfo?.checkedOk ? "Tudo certo" : "Modo Local"}
          </div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            {updateInfo?.checkedOk
              ? `ForgePC ${updateInfo.currentVersion} atualizado`
              : `ForgePC ${appVersion} pronto`}
          </h2>
        </div>
      )}

      {/* ACT 2C: New Update Available */}
      {phase === "update_ready" && updateInfo && (
        <div
          key="update_ready"
          onClick={(e) => e.stopPropagation()}
          className="relative z-10 flex flex-col items-center text-center px-8 max-w-lg w-full intro-stage-enter"
        >
          <div className="text-[10.5px] font-mono-code uppercase tracking-[0.24em] text-zinc-400 mb-2">
            Atualização automática
          </div>

          <h2 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-white">
            {updateError ? "Não foi possível atualizar" : "Atualizando o ForgePC"}
          </h2>

          <div className="mt-4 flex items-center gap-3 font-mono-code text-sm">
            <span className="text-zinc-500">{updateInfo.currentVersion}</span>
            <ArrowRight className="w-4 h-4 text-zinc-400" />
            <span className="text-white font-semibold">{updateInfo.latestVersion}</span>
            {updateInfo.assetSizeMb > 0 && (
              <span className="text-zinc-500 text-xs">
                ({updateInfo.assetSizeMb.toFixed(0)} MB)
              </span>
            )}
          </div>

          <div className="intro-line w-48 h-px my-4 bg-gradient-to-r from-transparent via-white/40 to-transparent" />

          {updateInfo.notes && (
            <div className="w-full max-h-28 overflow-y-auto text-left text-xs text-zinc-400 leading-relaxed bg-white/[0.03] border border-white/[0.08] rounded-xl px-4 py-3 mb-5 whitespace-pre-line">
              {updateInfo.notes}
            </div>
          )}

          {downloading && progress && (
            <div className="w-full space-y-2 mb-5">
              <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-300 tabular-nums">
                <span>
                  {progress.stage === "restarting"
                    ? "Substituindo executável e reiniciando..."
                    : progress.stage === "verifying"
                      ? "Verificando integridade do executável..."
                      : `Baixando ${updateInfo.latestVersion}...`}
                </span>
                <span>
                  {progress.percent}%
                  {progress.totalMb > 0 &&
                    ` (${progress.downloadedMb.toFixed(1)} / ${progress.totalMb.toFixed(1)} MB)`}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-200"
                  style={{ width: `${Math.max(2, progress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {updateError && (
            <p className="text-xs text-zinc-300 mb-4 px-3 py-2 rounded-lg bg-white/[0.05] border border-white/15">
              {updateError}
            </p>
          )}

          {updateError && !downloading && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              {updateNeedsAdmin ? (
                <button
                  onClick={() => relaunchAsAdmin()}
                  className="btn-mono-primary px-5 py-2.5 rounded-xl text-xs cursor-pointer flex items-center gap-2"
                >
                  <Download className="w-3.5 h-3.5" />
                  Atualizar como Administrador
                </button>
              ) : (
                <button
                  onClick={handleDownloadUpdate}
                  className="btn-mono-primary px-5 py-2.5 rounded-xl text-xs cursor-pointer flex items-center gap-2"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tentar novamente
                </button>
              )}
              <button
                onClick={() => proceedAfterUpdateCheck()}
                className="btn-mono-secondary px-4 py-2.5 rounded-xl text-xs font-medium cursor-pointer"
              >
                Continuar sem atualizar
              </button>
            </div>
          )}
        </div>
      )}

      {/* FIRST-RUN ONBOARDING: Choose Lightweight Mode (~5 MB) vs FiveM Pack Plugin (+421 MB) */}
      {phase === "onboarding" && (
        <div
          key="onboarding"
          onClick={(e) => e.stopPropagation()}
          className="relative z-10 flex flex-col items-center text-center px-8 max-w-2xl w-full intro-stage-enter"
        >
          <div className="mb-2 flex items-center gap-3">
            <span className="w-5 h-px bg-white/30" />
            <span className="text-[10.5px] font-mono-code uppercase tracking-[0.22em] text-zinc-400">
              Configuração Inicial · 1ª Abertura
            </span>
            <span className="w-5 h-px bg-white/30" />
          </div>

          <h2 className="text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-white">
            Deseja instalar o Pacote FiveM agora?
          </h2>
          <p className="mt-2 text-xs sm:text-[13px] text-zinc-400 max-w-lg leading-relaxed">
            O ForgePC agora é ultra leve (~5 MB). Você pode instalar os mods do FiveM como plugin agora ou a qualquer momento na aba <strong className="text-zinc-200">Configurações</strong>.
          </p>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3 w-full text-left">
            {/* Option 1: Lightweight Mode */}
            <button
              onClick={handleChooseLiteMode}
              disabled={installingPlugin}
              className="rounded-xl p-4 bg-[#0B0B0D] hover:bg-white/[0.06] border border-white/[0.12] hover:border-white/35 transition-all cursor-pointer disabled:opacity-40 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Feather className="w-4 h-4 text-white" />
                  <span className="text-[10px] font-mono-code uppercase text-zinc-400">
                    Instantâneo · ~5 MB
                  </span>
                </div>
                <div className="text-sm font-semibold text-white">
                  Modo Leve (Sem Mods FiveM)
                </div>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Abre na hora com Hardware, Apps, VALORANT, Skills de IA, Otimizador, Presets 2K/Low e Cache FiveM.
                </p>
              </div>
              <div className="pt-2 border-t border-white/[0.07] text-[11px] font-mono-code text-zinc-300">
                Continuar agora -&gt;
              </div>
            </button>

            {/* Option 2: Download FiveM Pack Plugin */}
            <button
              onClick={handleChooseInstallFivem}
              disabled={installingPlugin}
              className="rounded-xl p-4 bg-white/[0.06] hover:bg-white/[0.1] border border-white/30 hover:border-white/55 transition-all cursor-pointer disabled:opacity-50 flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Package className="w-4 h-4 text-white" />
                  <span className="text-[10px] font-mono-code uppercase text-white font-semibold">
                    Plugin · +421 MB
                  </span>
                </div>
                <div className="text-sm font-semibold text-white">
                  Baixar Pacote FiveM Completo
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Baixa Ks Graphic V3 (iKsI), 11 Mods .rpf (iKsM), Mod de Som Paintball e ReShade + 28 presets.
                </p>
              </div>
              <div className="pt-2 border-t border-white/[0.1] text-[11px] font-mono-code text-white font-semibold flex items-center gap-1.5">
                <Download className="w-3.5 h-3.5" />
                {installingPlugin ? "Baixando plugin..." : "Baixar e Instalar Agora"}
              </div>
            </button>
          </div>

          {installingPlugin && pluginProgress && (
            <div className="w-full space-y-2 mt-5">
              <div className="flex items-center justify-between text-[11px] font-mono-code text-zinc-300 tabular-nums">
                <span>
                  {pluginProgress.stage === "verifying"
                    ? "Validando 1.279 arquivos do Pacote FiveM..."
                    : "Baixando Pacote FiveM..."}
                </span>
                <span>
                  {pluginProgress.percent}% ({pluginProgress.downloadedMb.toFixed(0)} /{" "}
                  {pluginProgress.totalMb.toFixed(0)} MB)
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-200"
                  style={{ width: `${Math.max(2, pluginProgress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {pluginError && (
            <div className="w-full mt-4 text-xs text-zinc-300 px-3.5 py-2.5 rounded-lg bg-white/[0.05] border border-white/15 flex flex-wrap items-center justify-between gap-2">
              <span className="text-left">{pluginError}</span>
              <button
                onClick={handleChooseLiteMode}
                className="btn-mono-secondary px-2.5 py-1 rounded text-[11px] cursor-pointer shrink-0"
              >
                Seguir no Modo Leve
              </button>
            </div>
          )}
        </div>
      )}

      {/* ACT 3: Stylish Personalized Welcome */}
      {(phase === "welcome" || phase === "exit") && (
        <div
          key="welcome"
          className="relative z-10 flex flex-col items-center text-center px-8 max-w-xl intro-stage-enter"
        >
          <div className="intro-fade-1 mb-3 flex items-center gap-3">
            <span className="w-5 h-px bg-white/30" />
            <span className="text-[10.5px] font-mono-code uppercase tracking-[0.24em] text-zinc-400">
              Sistema Pronto
            </span>
            <span className="w-5 h-px bg-white/30" />
          </div>

          <h2 className="intro-welcome-text text-3xl sm:text-5xl font-semibold tracking-[-0.03em]">
            Bem-vindo, {cleanName}.
          </h2>

          <div className="intro-line w-56 h-[1.5px] mt-5 bg-gradient-to-r from-transparent via-white/80 to-transparent" />
        </div>
      )}

      {/* Real Background Boot Loading Bar (always visible during automatic intro phases) */}
      {phase !== "update_ready" && phase !== "onboarding" && (
        <div className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 z-10 w-64 sm:w-80 space-y-2">
          <div className="flex items-center justify-between text-[10px] font-mono-code text-zinc-500 tabular-nums">
            <span className="truncate pr-2">{bootStatusText}</span>
            <span className="text-zinc-300 shrink-0">{combinedProgress}%</span>
          </div>
          <div className="w-full h-[2px] rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-white/50 via-white to-white transition-all duration-300 ease-out"
              style={{ width: `${combinedProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Subtle Skip Hint */}
      {canClickToSkip && (
        <div className="absolute bottom-7 right-8 z-10 text-[10px] font-mono-code uppercase tracking-[0.16em] text-zinc-600 hover:text-zinc-300 transition-colors cursor-pointer">
          Pular · ESC
        </div>
      )}
    </div>
  );
}
