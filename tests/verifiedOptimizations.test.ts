import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Sidebar } from "../src/components/Sidebar.tsx";
import { TabOrderContext } from "../src/components/TabEyebrow.tsx";
import { VerifiedOptimizationsTab } from "../src/components/VerifiedOptimizationsTab.tsx";
import {
  PINNED_LAST_TAB,
  TAB_META,
  TAB_ORDER,
  isTabId,
  normalizeTabOrder,
} from "../src/data/navigation.ts";
import {
  EXCLUDED_PLACEBO_OR_RISKY,
  VERIFIED_OPTIMIZATIONS,
  filterVerifiedOptimizations,
  validateClientIniPath,
} from "../src/data/verifiedOptimizations.ts";
import {
  applyVerifiedOptimization,
  applyVerifiedOptimizationsBatch,
  getVerifiedOptimizationsStatus,
  revertVerifiedIniBackup,
  scanVerifiedIniTargets,
} from "../src/lib/tauriBridge.ts";
import type { HardwareInfo } from "../src/types.ts";

const SAMPLE_HARDWARE: HardwareInfo = {
  hostname: "TEST-RIG",
  osName: "Windows 11 Pro",
  osBuild: "26100",
  cpuName: "AMD Ryzen 5 5600 6-Core Processor",
  cpuVendor: "AMD",
  cpuCores: 6,
  cpuThreads: 12,
  ramTotalGb: 16,
  motherboardVendor: "Gigabyte",
  motherboardModel: "B450M DS3H V2",
  gpus: [
    {
      name: "NVIDIA GeForce RTX 4060",
      vendor: "NVIDIA",
      driverVersion: "32.0.16.2101",
      vramGb: 8,
    },
  ],
  disks: [
    {
      drive: "C:",
      label: "NVMe",
      totalGb: 250,
      freeGb: 100,
      mediaType: "SSD",
      busType: "NVMe",
    },
  ],
  peripherals: [],
  recommendations: [],
  isAdmin: true,
};

// ---------------------------------------------------------------------------
// 1. Tab presence & selectability
// ---------------------------------------------------------------------------

test("verified tab is registered in navigation order and metadata", () => {
  assert.ok(TAB_ORDER.includes("verified"), "TAB_ORDER must include 'verified'");
  assert.equal(
    TAB_ORDER[TAB_ORDER.length - 1],
    PINNED_LAST_TAB,
    "PINNED_LAST_TAB ('settings') must remain last"
  );
  assert.equal(isTabId("verified"), true);
  assert.equal(isTabId("nonexistent-tab"), false);

  const meta = TAB_META.verified;
  assert.ok(meta, "TAB_META.verified must exist");
  assert.equal(meta.label, "Ajustes Verificados");
  assert.ok(meta.hint.trim().length > 0);
  assert.ok(meta.keywords.trim().length > 0);
});

test("normalizeTabOrder preserves and appends 'verified' while keeping 'settings' last", () => {
  // Legacy profile missing "verified"
  const legacyNormalized = normalizeTabOrder(["overview", "tweaks", "settings", "apps"]);
  assert.ok(legacyNormalized.includes("verified"));
  assert.equal(legacyNormalized[legacyNormalized.length - 1], "settings");
  assert.equal(new Set(legacyNormalized).size, TAB_ORDER.length);

  // Custom order preserving "verified" and dropping duplicates / unknown IDs
  const customNormalized = normalizeTabOrder([
    "verified",
    "overview",
    "verified",
    "unknown_tab",
    "settings",
  ]);
  assert.equal(customNormalized[0], "verified");
  assert.equal(customNormalized[customNormalized.length - 1], "settings");
  assert.equal(customNormalized.filter((t) => t === "verified").length, 1);
});

test("Sidebar renders selectable 'Ajustes Verificados' tab button via SSR", () => {
  const html = renderToStaticMarkup(
    createElement(Sidebar, {
      order: TAB_ORDER,
      activeTab: "verified",
      onSelectTab: () => {},
      onOpenPalette: () => {},
      hardware: SAMPLE_HARDWARE,
      selectedAppsCount: 0,
      gamesCount: 3,
      upgradesCount: 0,
    })
  );

  assert.match(html, /Ajustes Verificados/);
  assert.match(html, /aria-current="page"/);
});

// ---------------------------------------------------------------------------
// 2. Catalog & source audit invariants
// ---------------------------------------------------------------------------

test("VERIFIED_OPTIMIZATIONS covers Windows (12) and .ini (4) items with valid sources and no placebo loss", () => {
  const windowsItems = VERIFIED_OPTIMIZATIONS.filter((i) => i.category === "windows");
  const iniItems = VERIFIED_OPTIMIZATIONS.filter((i) => i.category === "ini");

  assert.equal(windowsItems.length, 12);
  assert.equal(iniItems.length, 4);
  assert.equal(new Set(VERIFIED_OPTIMIZATIONS.map((i) => i.id)).size, VERIFIED_OPTIMIZATIONS.length);

  for (const item of VERIFIED_OPTIMIZATIONS) {
    assert.ok(item.id.trim().length > 0);
    assert.ok(item.name.trim().length > 0);
    assert.ok(item.objectiveGain.trim().length > 0, `${item.id} missing objectiveGain`);
    assert.ok(item.noLossRationale.trim().length > 0, `${item.id} missing noLossRationale`);
    assert.ok(item.mechanism.length > 0, `${item.id} missing mechanism`);
    assert.ok(item.guardrails.trim().length > 0, `${item.id} missing guardrails`);
    assert.ok(item.sourceName.trim().length > 0, `${item.id} missing sourceName`);

    const parsed = new URL(item.sourceUrl);
    assert.equal(parsed.protocol, "https:", `${item.id} sourceUrl must be https://`);
  }

  for (const iniItem of iniItems) {
    assert.ok(
      iniItem.expectedFileName === "Engine.ini" ||
        iniItem.expectedFileName === "Input.ini" ||
        iniItem.expectedFileName === "dxvk.conf",
      `Unexpected expectedFileName for ${iniItem.id}: ${iniItem.expectedFileName}`
    );
    assert.ok((iniItem.targetHint ?? "").trim().length > 0);
  }

  // Verify UI animations optimization preserves ClearType & thumbnails rather than VisualFXSetting=2
  const animItem = VERIFIED_OPTIMIZATIONS.find((i) => i.id === "win-ui-animations-clean");
  assert.ok(animItem);
  const animMechanism = animItem.mechanism.join(" ");
  assert.match(animMechanism, /FontSmoothing/);
  assert.match(animMechanism, /IconsOnly=0/);
  assert.doesNotMatch(animMechanism, /VisualFXSetting\s*=\s*2/);

  // Verify excluded placebo/risky notes also carry valid HTTPS references
  assert.ok(EXCLUDED_PLACEBO_OR_RISKY.length >= 4);
  for (const excl of EXCLUDED_PLACEBO_OR_RISKY) {
    assert.equal(new URL(excl.sourceUrl).protocol, "https:");
  }
});

test("filterVerifiedOptimizations filters accurately by category and accent-insensitive query", () => {
  assert.equal(filterVerifiedOptimizations(VERIFIED_OPTIMIZATIONS, "all", "").length, 16);
  assert.equal(filterVerifiedOptimizations(VERIFIED_OPTIMIZATIONS, "windows", "").length, 12);
  assert.equal(filterVerifiedOptimizations(VERIFIED_OPTIMIZATIONS, "ini", "").length, 4);

  const animMatches = filterVerifiedOptimizations(VERIFIED_OPTIMIZATIONS, "windows", "animacoes");
  assert.ok(animMatches.some((i) => i.id === "win-ui-animations-clean"));

  const mouseMatches = filterVerifiedOptimizations(VERIFIED_OPTIMIZATIONS, "ini", "suavizacao");
  assert.deepEqual(
    mouseMatches.map((i) => i.id),
    ["ini-ue-raw-mouse"]
  );

  const dxvkMatches = filterVerifiedOptimizations(VERIFIED_OPTIMIZATIONS, "all", "dxvk");
  assert.deepEqual(
    dxvkMatches.map((i) => i.id),
    ["ini-dxvk-low-latency"]
  );
});

// ---------------------------------------------------------------------------
// 3. Safe error handling for missing targets & invalid inputs
// ---------------------------------------------------------------------------

test("validateClientIniPath rejects invalid inputs, traversal, bad extensions and mismatched filenames", () => {
  const cases: Array<{ path: string; expected?: string; shouldPass: boolean }> = [
    { path: "", expected: "Engine.ini", shouldPass: false },
    { path: "   ", expected: "Engine.ini", shouldPass: false },
    { path: "C:\\Games\\..\\Engine.ini", expected: "Engine.ini", shouldPass: false },
    { path: "../Input.ini", expected: "Input.ini", shouldPass: false },
    { path: "C:\\Games\\Config\\", expected: "Engine.ini", shouldPass: false },
    { path: "C:\\Games\\notes.txt", expected: "Engine.ini", shouldPass: false },
    { path: "C:\\Games\\Game.exe", expected: "dxvk.conf", shouldPass: false },
    { path: "C:\\Games\\Engine.ini", expected: "Input.ini", shouldPass: false },
    { path: "C:\\Games\\Input.ini", expected: "dxvk.conf", shouldPass: false },
    { path: "C:\\Games\\Config\\Engine.ini", expected: "Engine.ini", shouldPass: true },
    { path: "C:\\Games\\Config\\input.ini", expected: "Input.ini", shouldPass: true },
    { path: "C:\\Games\\dxvk.conf", expected: "dxvk.conf", shouldPass: true },
  ];

  for (const tc of cases) {
    const res = validateClientIniPath(tc.path, tc.expected);
    assert.equal(
      res.valid,
      tc.shouldPass,
      `Expected valid=${tc.shouldPass} for path='${tc.path}' expected='${tc.expected}', got error='${res.error}'`
    );
    if (!tc.shouldPass) {
      assert.ok((res.error ?? "").length > 0);
    }
  }
});

test("preview-mode bridge rejects invalid/missing targets safely and executes full apply/revert lifecycle", async () => {
  const targets = await scanVerifiedIniTargets();
  const engineTarget = targets.find((t) => t.fileName === "Engine.ini");
  const inputTarget = targets.find((t) => t.fileName === "Input.ini");
  const dxvkTarget = targets.find((t) => t.fileName === "dxvk.conf");
  assert.ok(engineTarget && inputTarget && dxvkTarget);

  // Invalid / missing inputs must never throw and must return ok: false
  const unknownRes = await applyVerifiedOptimization("does-not-exist", false);
  assert.equal(unknownRes.ok, false);

  const missingPathRes = await applyVerifiedOptimization(
    "ini-ue-pso-async",
    false,
    "C:\\NonExistent\\Engine.ini"
  );
  assert.equal(missingPathRes.ok, false);

  const badExtRes = await applyVerifiedOptimization(
    "ini-ue-pso-async",
    false,
    "C:\\Games\\readme.txt"
  );
  assert.equal(badExtRes.ok, false);

  const traversalRes = await applyVerifiedOptimization(
    "ini-ue-pso-async",
    false,
    "C:\\Users\\..\\Engine.ini"
  );
  assert.equal(traversalRes.ok, false);

  const mismatchRes = await applyVerifiedOptimization(
    "ini-ue-raw-mouse",
    false,
    engineTarget.path
  );
  assert.equal(mismatchRes.ok, false);

  const missingBackupRevert = await revertVerifiedIniBackup(engineTarget.path);
  assert.equal(missingBackupRevert.ok, false);

  // Apply two Engine.ini presets + Input.ini + dxvk.conf + Windows optimization
  assert.equal((await applyVerifiedOptimization("win-transparency-off", false)).ok, true);
  assert.equal(
    (await applyVerifiedOptimization("ini-ue-pso-async", false, engineTarget.path, 8)).ok,
    true
  );
  assert.equal(
    (await applyVerifiedOptimization("ini-ue-vram-streaming", false, engineTarget.path, 8)).ok,
    true
  );
  assert.equal(
    (await applyVerifiedOptimization("ini-ue-raw-mouse", false, inputTarget.path)).ok,
    true
  );
  assert.equal(
    (await applyVerifiedOptimization("ini-dxvk-low-latency", false, dxvkTarget.path)).ok,
    true
  );

  const activeStatus = await getVerifiedOptimizationsStatus({
    "Engine.ini": engineTarget.path,
    "Input.ini": inputTarget.path,
    "dxvk.conf": dxvkTarget.path,
  });
  assert.equal(activeStatus.states["win-transparency-off"], true);
  assert.equal(activeStatus.states["ini-ue-pso-async"], true);
  assert.equal(activeStatus.states["ini-ue-vram-streaming"], true);
  assert.equal(activeStatus.states["ini-ue-raw-mouse"], true);
  assert.equal(activeStatus.states["ini-dxvk-low-latency"], true);
  assert.equal(activeStatus.iniTargetsStatus["Engine.ini"]?.hasBackup, true);
  assert.equal(activeStatus.iniTargetsStatus["Engine.ini"]?.valid, true);

  // Per-item revert of ini-ue-pso-async must preserve ini-ue-vram-streaming and backup
  assert.equal(
    (await applyVerifiedOptimization("ini-ue-pso-async", true, engineTarget.path)).ok,
    true
  );
  const afterSingleRevert = await getVerifiedOptimizationsStatus({
    "Engine.ini": engineTarget.path,
    "Input.ini": inputTarget.path,
    "dxvk.conf": dxvkTarget.path,
  });
  assert.equal(afterSingleRevert.states["ini-ue-pso-async"], false);
  assert.equal(afterSingleRevert.states["ini-ue-vram-streaming"], true);
  assert.equal(afterSingleRevert.iniTargetsStatus["Engine.ini"]?.hasBackup, true);

  // Full .forgepc.bak restore resets remaining Engine.ini entries and backup flag
  assert.equal((await revertVerifiedIniBackup(engineTarget.path)).ok, true);
  const afterFullRestore = await getVerifiedOptimizationsStatus({
    "Engine.ini": engineTarget.path,
    "Input.ini": inputTarget.path,
    "dxvk.conf": dxvkTarget.path,
  });
  assert.equal(afterFullRestore.states["ini-ue-vram-streaming"], false);
  assert.equal(afterFullRestore.iniTargetsStatus["Engine.ini"]?.hasBackup, false);

  // Batch with mixed valid and missing targets must never throw and must report per-item results
  const batchRes = await applyVerifiedOptimizationsBatch(
    ["win-gamedvr-off", "ini-ue-pso-async", "unknown-id"],
    false,
    { "Engine.ini": "C:\\Missing\\Engine.ini" },
    8
  );
  assert.equal(batchRes.length, 3);
  assert.equal(batchRes[0].ok, true);
  assert.equal(batchRes[1].ok, false);
  assert.equal(batchRes[2].ok, false);

  // Clean up remaining preview state
  await applyVerifiedOptimization("win-transparency-off", true);
  await applyVerifiedOptimization("win-gamedvr-off", true);
  await revertVerifiedIniBackup(inputTarget.path);
  await revertVerifiedIniBackup(dxvkTarget.path);
});

// ---------------------------------------------------------------------------
// 4. SSR Render of VerifiedOptimizationsTab
// ---------------------------------------------------------------------------

test("VerifiedOptimizationsTab renders cleanly via renderToStaticMarkup with Windows & .ini items", () => {
  const html = renderToStaticMarkup(
    createElement(
      TabOrderContext.Provider,
      { value: TAB_ORDER },
      createElement(VerifiedOptimizationsTab, {
        hardware: SAMPLE_HARDWARE,
        isAdmin: true,
        isBusy: false,
        onCreateRestorePoint: () => {},
        onNotify: () => {},
      })
    )
  );

  assert.match(html, /Ajustes Verificados/);
  assert.match(html, /Criar ponto de restauração/);
  assert.match(html, /Desativar Animações Não Essenciais/);
  assert.match(html, /Hardware-Accelerated GPU Scheduling/);
  assert.match(html, /Cache de PSO &amp; Loading Assíncrono/);
  assert.match(html, /Input Bruto &amp; Sem Suavização/);
  assert.match(html, /DXVK — Fila de Frames Mínima/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /https:\/\/forums\.blurbusters\.com/);
  assert.match(html, /https:\/\/dev\.epicgames\.com/);

  // Non-admin view renders elevation banner safely
  const nonAdminHtml = renderToStaticMarkup(
    createElement(VerifiedOptimizationsTab, {
      hardware: SAMPLE_HARDWARE,
      isAdmin: false,
      isBusy: false,
      onCreateRestorePoint: () => {},
    })
  );
  assert.match(nonAdminHtml, /Reiniciar como Admin/);
});
