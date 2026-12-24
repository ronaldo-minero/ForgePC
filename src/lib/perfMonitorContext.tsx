import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  clearPerfHistory as clearBackendPerfHistory,
  getLivePerfSnapshot,
  getPerfHistory,
  subscribePerfStream,
} from "./tauriBridge";
import type { LivePerfSnapshot } from "../types";

export type PerfWindowSecs = 30 | 60 | 180;

const MAX_BUFFER_SAMPLES = 240;
const STREAM_INTERVAL_MS = 1000;

export interface PerfMonitorContextValue {
  latest: LivePerfSnapshot | null;
  history: LivePerfSnapshot[];
  paused: boolean;
  setPaused: (paused: boolean) => void;
  togglePaused: () => void;
  windowSecs: PerfWindowSecs;
  setWindowSecs: (secs: PerfWindowSecs) => void;
  clearHistory: () => void;
  sampleNow: () => Promise<void>;
}

const PerfMonitorContext = createContext<PerfMonitorContextValue | null>(null);

function appendSample(prev: LivePerfSnapshot[], next: LivePerfSnapshot): LivePerfSnapshot[] {
  const last = prev[prev.length - 1];
  if (last && next.timestampMs > 0 && last.timestampMs === next.timestampMs) {
    return [...prev.slice(0, -1), next];
  }
  const merged = [...prev, next];
  return merged.length > MAX_BUFFER_SAMPLES
    ? merged.slice(merged.length - MAX_BUFFER_SAMPLES)
    : merged;
}

export function PerfMonitorProvider({ children }: { children: ReactNode }) {
  const [history, setHistory] = useState<LivePerfSnapshot[]>([]);
  const [paused, setPaused] = useState(false);
  const [windowSecs, setWindowSecs] = useState<PerfWindowSecs>(60);
  const seededRef = useRef(false);

  // Seed from backend ring buffer once on mount so reopening or hot-reloading keeps history
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    let alive = true;
    getPerfHistory()
      .then((initial) => {
        if (!alive || !Array.isArray(initial) || initial.length === 0) return;
        setHistory((prev) => {
          if (prev.length >= initial.length) return prev;
          return initial.slice(-MAX_BUFFER_SAMPLES);
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Single shared 1 Hz stream while window is visible and not paused
  useEffect(() => {
    if (paused) return;
    let stop: (() => void) | null = null;
    let cancelled = false;

    const handleSample = (snap: LivePerfSnapshot) => {
      setHistory((prev) => appendSample(prev, snap));
    };

    const start = () => {
      if (stop || document.visibilityState !== "visible") return;
      const pending = subscribePerfStream(handleSample, STREAM_INTERVAL_MS);
      stop = () => {
        void pending.then((fn) => fn());
      };
      pending.catch(() => {
        stop = null;
      });
      if (cancelled) halt();
    };

    const halt = () => {
      stop?.();
      stop = null;
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") start();
      else halt();
    };

    start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      halt();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [paused]);

  const togglePaused = useCallback(() => {
    setPaused((p) => !p);
  }, []);

  const clearHistory = useCallback(() => {
    setHistory((prev) => (prev.length > 0 ? [prev[prev.length - 1]] : []));
    void clearBackendPerfHistory().catch(() => {});
  }, []);

  const sampleNow = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    try {
      const snap = await getLivePerfSnapshot();
      setHistory((prev) => appendSample(prev, snap));
    } catch {
      // ignore transient read errors
    }
  }, []);

  const latest = history.length > 0 ? history[history.length - 1] : null;

  const value = useMemo<PerfMonitorContextValue>(
    () => ({
      latest,
      history,
      paused,
      setPaused,
      togglePaused,
      windowSecs,
      setWindowSecs,
      clearHistory,
      sampleNow,
    }),
    [latest, history, paused, togglePaused, windowSecs, clearHistory, sampleNow]
  );

  return (
    <PerfMonitorContext.Provider value={value}>
      {children}
    </PerfMonitorContext.Provider>
  );
}

export function usePerfMonitor(): PerfMonitorContextValue {
  const ctx = useContext(PerfMonitorContext);
  if (!ctx) {
    throw new Error("usePerfMonitor must be used inside PerfMonitorProvider");
  }
  return ctx;
}
