import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GameAutoProfilesPanel } from "../src/components/GameAutoProfilesPanel.tsx";
import { TitleBar } from "../src/components/TitleBar.tsx";
import {
  DEFAULT_GAME_AUTO_PROFILES_CONFIG,
  describeProfileActions,
  normalizeGameAutoProfilesConfig,
  resolveEffectiveProfileMode,
} from "../src/data/gameAutoProfiles.ts";
import {
  applyGameProfileNow,
  getGameWatcherState,
  listRunningProcessNames,
  restoreActiveGameSession,
  setGameWatcherPaused,
  syncGameProfilesConfig,
} from "../src/lib/tauriBridge.ts";
import type { GameWatcherState } from "../src/types.ts";

test("default game auto-profiles config is opt-in and Vanguard-conservative", () => {
  assert.equal(DEFAULT_GAME_AUTO_PROFILES_CONFIG.enabled, false);
  assert.equal(DEFAULT_GAME_AUTO_PROFILES_CONFIG.activationMode, "ask");

  const valorant = DEFAULT_GAME_AUTO_PROFILES_CONFIG.profiles.find(
    (p) => p.id === "auto-valorant"
  );
  assert.ok(valorant, "VALORANT profile must exist by default");
  assert.equal(valorant.modeOverride, "ask", "VALORANT must default to asking before applying");
  assert.equal(
    valorant.switchResolution,
    false,
    "VALORANT resolution switch must be explicit opt-in"
  );
  assert.equal(valorant.antiCheatLevel, "kernel");
  assert.equal(valorant.restoreOnExit, true);
  assert.ok(valorant.processNames.includes("VALORANT-Win64-Shipping.exe"));

  const fivem = DEFAULT_GAME_AUTO_PROFILES_CONFIG.profiles.find(
    (p) => p.id === "auto-fivem"
  );
  assert.ok(fivem, "FiveM profile must exist by default");
  assert.ok(fivem.processNames.some((p) => p.includes("FiveM*GTAProcess.exe")));
});

test("normalizeGameAutoProfilesConfig sanitizes legacy/null inputs and clamps delay", () => {
  const fromNull = normalizeGameAutoProfilesConfig(null);
  assert.equal(fromNull.enabled, false);
  assert.equal(fromNull.activationMode, "ask");
  assert.equal(fromNull.profiles.length, DEFAULT_GAME_AUTO_PROFILES_CONFIG.profiles.length);

  const clamped = normalizeGameAutoProfilesConfig({
    enabled: true,
    activationMode: "auto",
    launchDelaySecs: 99,
    notifyWindows: false,
    profiles: [
      {
        id: "custom-1",
        name: "CS2",
        processNames: [" cs2.exe ", "CS2.EXE", ""],
        enabled: true,
        modeOverride: "inherit",
        switchResolution: true,
        targetWidth: 1280,
        targetHeight: 960,
        targetHz: 180,
        powerPlanHighPerf: true,
        cleanRamStandby: true,
        closeProcesses: ["chrome.exe", "CHROME.EXE"],
        restoreOnExit: true,
      },
    ],
  });
  assert.equal(clamped.launchDelaySecs, 15);
  assert.equal(clamped.profiles[0].processNames.length, 1);
  assert.equal(clamped.profiles[0].closeProcesses.length, 1);
});

test("resolveEffectiveProfileMode keeps VALORANT in ask mode even when global is auto", () => {
  const valorant = DEFAULT_GAME_AUTO_PROFILES_CONFIG.profiles.find(
    (p) => p.id === "auto-valorant"
  )!;
  const fivem = DEFAULT_GAME_AUTO_PROFILES_CONFIG.profiles.find(
    (p) => p.id === "auto-fivem"
  )!;

  assert.equal(resolveEffectiveProfileMode(valorant, "auto"), "ask");
  assert.equal(resolveEffectiveProfileMode(fivem, "auto"), "auto");
  assert.equal(resolveEffectiveProfileMode(fivem, "ask"), "ask");
});

test("describeProfileActions lists only enabled actions", () => {
  const actions = describeProfileActions({
    id: "t1",
    name: "Teste",
    processNames: ["game.exe"],
    enabled: true,
    modeOverride: "inherit",
    switchResolution: true,
    targetWidth: 1568,
    targetHeight: 1080,
    targetHz: null,
    powerPlanHighPerf: true,
    cleanRamStandby: true,
    closeProcesses: ["chrome.exe", "Spotify.exe"],
    restoreOnExit: true,
  });

  assert.deepEqual(actions, [
    "Resolução 1568×1080",
    "Energia: Alto Desempenho",
    "Limpar cache de RAM (Standby)",
    "Fechar 2 apps",
  ]);
});

test("preview IPC lifecycle supports sync, pause, pre-launch apply, and restore", async () => {
  const synced = await syncGameProfilesConfig({
    ...DEFAULT_GAME_AUTO_PROFILES_CONFIG,
    enabled: true,
    activationMode: "ask",
  });
  assert.equal(synced.enabled, true);
  assert.equal(synced.watcherRunning, true);

  const paused = await setGameWatcherPaused(true);
  assert.equal(paused.pausedForSession, true);
  assert.equal(paused.watcherRunning, false);

  const applied = await applyGameProfileNow("auto-valorant");
  assert.equal(applied.ok, true);

  const stateAfterApply = await getGameWatcherState();
  assert.equal(stateAfterApply.activeSession?.profileId, "auto-valorant");
  assert.equal(stateAfterApply.activeSession?.waitingForGame, true);

  const restored = await restoreActiveGameSession();
  assert.equal(restored.ok, true);

  const stateAfterRestore = await getGameWatcherState();
  assert.equal(stateAfterRestore.activeSession, null);

  const procs = await listRunningProcessNames();
  assert.ok(procs.length > 0);

  // Reset preview watcher back to default disabled state
  await setGameWatcherPaused(false);
  await syncGameProfilesConfig(DEFAULT_GAME_AUTO_PROFILES_CONFIG);
});

test("GameAutoProfilesPanel and TitleBar render SSR cleanly for active and idle states", () => {
  const idleState: GameWatcherState = {
    watcherRunning: false,
    pausedForSession: false,
    enabled: false,
    activationMode: "ask",
    activeSession: null,
    pendingPrompt: null,
    runningMatchedProfileId: null,
    runningMatchedProcess: null,
  };

  const panelHtml = renderToStaticMarkup(
    createElement(GameAutoProfilesPanel, {
      config: DEFAULT_GAME_AUTO_PROFILES_CONFIG,
      watcherState: idleState,
      onChangeConfig: () => {},
    })
  );

  assert.match(panelHtml, /Auto-Perfis por Jogo/);
  assert.match(panelHtml, /Perguntar antes \(Recomendado\)/);
  assert.match(panelHtml, /Escudo Vanguard/);
  assert.match(panelHtml, /VALORANT/);
  assert.match(panelHtml, /FiveM \/ GTA V/);
  assert.match(panelHtml, /Preparar antes de abrir/);

  const activeState: GameWatcherState = {
    ...idleState,
    enabled: true,
    watcherRunning: true,
    activeSession: {
      profileId: "auto-valorant",
      profileName: "VALORANT",
      matchedProcess: "VALORANT-Win64-Shipping.exe",
      appliedManually: true,
      waitingForGame: false,
      resolutionChanged: true,
      appliedResolution: "1568×1080 @180Hz",
      previousWidth: 1920,
      previousHeight: 1080,
      previousHz: 180,
      powerPlanChanged: true,
      previousPowerGuid: "381b4222-f694-41f0-9685-ff5bb260df2e",
      closedProcesses: [],
      restoreOnExit: true,
      appliedAt: "14:30:00",
    },
  };

  const titleBarHtml = renderToStaticMarkup(
    createElement(TitleBar, {
      isAdmin: true,
      appVersion: "v1.6.0",
      activeTaskLabel: null,
      batteries: { mouse: null, headset: null, controller: null },
      gameWatcherState: activeState,
    })
  );
  assert.match(titleBarHtml, /VALORANT/);
  assert.match(titleBarHtml, /1568×1080/);
  assert.match(titleBarHtml, /Restaurar/);
});
