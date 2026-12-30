import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GamesTab } from "../src/components/GamesTab.tsx";
import { TabOrderContext } from "../src/components/TabEyebrow.tsx";
import { TAB_ORDER } from "../src/data/navigation.ts";
import {
  LOW_CITIZEN_CHOICES,
  ULTRA_CITIZEN_CHOICES,
  formatCitizenStageText,
  formatInstalledCitizenLabel,
  getApplyPresetButtonLabel,
} from "../src/lib/fivemCitizens.ts";
import {
  applyFivemGraphicsPreset,
  downloadFivemCitizenPack,
  getFivemCitizensStatus,
  removeFivemCitizenCache,
} from "../src/lib/tauriBridge.ts";
import type { GameGuide } from "../src/types.ts";

const SAMPLE_FIVEM_GAME: GameGuide = {
  id: "fivem",
  name: "FiveM",
  iconEmoji: "",
  accent: "amber",
  mode: "auto",
  gameFolder: "%LOCALAPPDATA%\\FiveM\\FiveM.app",
  configFolder: "%APPDATA%\\CitizenFX",
  summary: "Presets gráficos, Citizens, mods e keybinds do FiveM.",
  autoActions: [],
  snippets: [],
  checklist: [],
  links: [],
};

test("ULTRA_CITIZEN_CHOICES offers Ks Graphic V3 (iKsC) and Keep Current options", () => {
  assert.deepEqual(
    ULTRA_CITIZEN_CHOICES.map((c) => c.id),
    ["ks_v3", "keep"]
  );
  assert.equal(ULTRA_CITIZEN_CHOICES[0].replacesCitizen, true);
  assert.equal(ULTRA_CITIZEN_CHOICES[1].replacesCitizen, false);
});

test("LOW_CITIZEN_CHOICES offers both low Citizens (@priv psiu, Massinha) and Keep Current", () => {
  assert.deepEqual(
    LOW_CITIZEN_CHOICES.map((c) => c.id),
    ["priv_psiu", "massinha_catatau", "keep"]
  );
  assert.equal(LOW_CITIZEN_CHOICES[0].replacesCitizen, true);
  assert.equal(LOW_CITIZEN_CHOICES[1].replacesCitizen, true);
  assert.equal(LOW_CITIZEN_CHOICES[2].replacesCitizen, false);
});

test("formatters produce clear PT-BR labels for installed citizen, stages and buttons", () => {
  assert.equal(formatInstalledCitizenLabel("ks_v3"), "Ks Graphic V3 (iKsC)");
  assert.equal(formatInstalledCitizenLabel("priv_psiu"), "@priv psiu (@silvathek1ng)");
  assert.equal(formatInstalledCitizenLabel("massinha_catatau"), "Massinha (by catatau)");
  assert.equal(formatInstalledCitizenLabel("custom"), "Padrão / Personalizada");
  assert.equal(formatInstalledCitizenLabel("missing"), "Ausente");

  assert.match(formatCitizenStageText("downloading", "@priv psiu"), /Baixando/);
  assert.match(formatCitizenStageText("verifying", "@priv psiu"), /SHA-256/);
  assert.match(formatCitizenStageText("replacing", "@priv psiu"), /Apagando citizen antiga/);

  assert.equal(
    getApplyPresetButtonLabel("ultra", "ks_v3", false),
    "Aplicar 2K ULTRA + Citizen Ks V3"
  );
  assert.equal(
    getApplyPresetButtonLabel("ultra", "keep", false),
    "Aplicar 2K ULTRA (Manter Citizen)"
  );
  assert.equal(
    getApplyPresetButtonLabel("low", "priv_psiu", false),
    "Aplicar FULL HD LOW + @priv psiu"
  );
  assert.equal(
    getApplyPresetButtonLabel("low", "massinha_catatau", false),
    "Aplicar FULL HD LOW + Massinha (catatau)"
  );
  assert.equal(
    getApplyPresetButtonLabel("low", "keep", false),
    "Aplicar FULL HD LOW (Manter Citizen)"
  );
});

test("preview-mode tauriBridge exposes all 3 Citizens and supports keep vs replace", async () => {
  const status = await getFivemCitizensStatus();
  assert.equal(status.fivemFound, true);
  assert.deepEqual(
    status.packs.map((p) => p.id),
    ["ks_v3", "priv_psiu", "massinha_catatau"]
  );

  const ultraReplace = await applyFivemGraphicsPreset("ultra", "RTX 4060", "ks_v3");
  assert.equal(ultraReplace.ok, true);
  assert.match(ultraReplace.message, /ks_v3/);

  const ultraKeep = await applyFivemGraphicsPreset("ultra", "RTX 4060", "keep");
  assert.equal(ultraKeep.ok, true);
  assert.match(ultraKeep.message, /mantida/i);

  const lowPsiu = await applyFivemGraphicsPreset("low", "RTX 4060", "priv_psiu");
  assert.equal(lowPsiu.ok, true);
  assert.match(lowPsiu.message, /priv_psiu/);

  const lowMassinha = await applyFivemGraphicsPreset("low", "RTX 4060", "massinha_catatau");
  assert.equal(lowMassinha.ok, true);
  assert.match(lowMassinha.message, /massinha_catatau/);

  const dl = await downloadFivemCitizenPack("priv_psiu");
  assert.equal(dl.ok, true);
  const rm = await removeFivemCitizenCache("priv_psiu");
  assert.equal(rm.ok, true);
});

test("GamesTab SSR renders FiveM Graphics with Ks V3, @priv psiu, Massinha and Keep options", () => {
  const html = renderToStaticMarkup(
    createElement(
      TabOrderContext.Provider,
      { value: TAB_ORDER },
      createElement(GamesTab, {
        games: [SAMPLE_FIVEM_GAME],
        detectedGpu: "NVIDIA GeForce RTX 4060",
        isBusy: false,
        onUpdateGames: () => {},
        onRunGameAction: () => {},
      })
    )
  );

  assert.match(html, /Troca Rápida de Gráfico &amp; Citizen - FiveM/);
  assert.match(html, /Citizen Ks Graphic V3 \(iKsC\)/);
  assert.match(html, /Citizen @priv psiu \(@silvathek1ng\)/);
  assert.match(html, /Citizen Massinha muito leve \(by catatau\)/);
  assert.match(html, /Manter Citizen atual/);
  assert.match(html, /Aplicar 2K ULTRA \+ Citizen Ks V3/);
  assert.match(html, /Aplicar FULL HD LOW \+ @priv psiu/);
});
