import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DiskHealthPanel } from "../src/components/DiskHealthPanel.tsx";
import {
  buildCrystalDiskTextReport,
  filterAndSortSmartAttributes,
  formatDataVolumeGb,
  formatPowerCycles,
  formatPowerOnHours,
  formatRawValue,
  maskSerial,
} from "../src/lib/diskHealth.ts";
import { getDiskHealthReport } from "../src/lib/tauriBridge.ts";
import type { DiskHealthScanResult, SmartAttribute } from "../src/types.ts";

const SAMPLE_ATTRS: SmartAttribute[] = [
  {
    id: "09",
    name: "Horas Ligado (Power-On Hours)",
    current: 100,
    worst: 100,
    threshold: 0,
    rawValue: 14778,
    rawHex: "0000000039BA",
    displayValue: "14.778 h (~1,7 anos)",
    status: "good",
    issueReason: null,
    isCritical: false,
  },
  {
    id: "05",
    name: "Setores Realocados (Reallocated Sectors Count)",
    current: 95,
    worst: 95,
    threshold: 10,
    rawValue: 12,
    rawHex: "00000000000C",
    displayValue: "12 setor(es)",
    status: "caution",
    issueReason: "[05] 12 setor(es) realocado(s) — o disco já precisou substituir blocos defeituosos.",
    isCritical: true,
  },
  {
    id: "0E",
    name: "Erros de Mídia e Integridade (Media and Data Integrity Errors)",
    current: null,
    worst: null,
    threshold: null,
    rawValue: 4,
    rawHex: "000000000004",
    displayValue: "4 erro(s)",
    status: "bad",
    issueReason: "4 erro(s) de mídia e integridade de dados detectados na NAND.",
    isCritical: true,
  },
];

test("formatters render PT-BR power-on hours, cycles, TBW and serial masking", () => {
  assert.match(formatPowerOnHours(14778), /14\.778 h/);
  assert.match(formatPowerOnHours(14778), /anos/);
  assert.match(formatPowerOnHours(72), /72 h \(3 dias\)/);
  assert.equal(formatPowerOnHours(null), "—");

  assert.equal(formatPowerCycles(2578), "2.578 vezes");
  assert.equal(formatPowerCycles(null), "—");

  assert.match(formatDataVolumeGb(82400), /TB/);
  assert.match(formatDataVolumeGb(512.4), /GB/);

  assert.equal(maskSerial("2020091900815", false), "2020091900815");
  assert.match(maskSerial("2020091900815", true), /^20•+15$/);
});

test("filterAndSortSmartAttributes filters issues, supports search and pins bad/caution first", () => {
  const sorted = filterAndSortSmartAttributes(SAMPLE_ATTRS, {
    mode: "all",
    issuesFirst: true,
  });
  assert.deepEqual(
    sorted.map((a) => a.id),
    ["0E", "05", "09"]
  );

  const onlyIssues = filterAndSortSmartAttributes(SAMPLE_ATTRS, {
    mode: "issues",
    issuesFirst: true,
  });
  assert.deepEqual(
    onlyIssues.map((a) => a.id),
    ["0E", "05"]
  );

  const byAccentInsensitiveQuery = filterAndSortSmartAttributes(SAMPLE_ATTRS, {
    mode: "all",
    query: "midia",
    issuesFirst: false,
  });
  assert.deepEqual(
    byAccentInsensitiveQuery.map((a) => a.id),
    ["0E"]
  );

  assert.equal(formatRawValue(SAMPLE_ATTRS[0], "hex"), "0000000039BA");
  assert.equal(formatRawValue(SAMPLE_ATTRS[0], "dec"), "14.778");
});

test("preview-mode getDiskHealthReport exposes NVMe and SATA disks with cycles, hours, health % and alerts", async () => {
  const report = await getDiskHealthReport();
  assert.equal(report.disks.length >= 2, true);
  const nvme = report.disks.find((d) => d.busType === "NVMe");
  assert.ok(nvme);
  assert.equal(nvme.healthPercent, 79);
  assert.equal(nvme.powerOnCount, 2578);
  assert.equal(nvme.powerOnHours, 14778);

  const sata = report.disks.find((d) => d.busType === "SATA");
  assert.ok(sata);
  assert.equal(sata.cautionCount > 0, true);
  assert.equal(sata.alerts.length > 0, true);

  const textReport = buildCrystalDiskTextReport(sata, true);
  assert.match(textReport, /ForgePC S\.M\.A\.R\.T\. Report/);
  assert.match(textReport, /Sensores com Alerta \/ Erro/);
  assert.match(textReport, /05/);
});

test("DiskHealthPanel SSR renders health %, cycles, hours, alerts and semantic SMART table", async () => {
  const report: DiskHealthScanResult = await getDiskHealthReport();
  // Put the warning SATA disk first so SSR shows the alert banner too
  const withAlertFirst: DiskHealthScanResult = {
    ...report,
    disks: [report.disks[1], report.disks[0]],
  };

  const html = renderToStaticMarkup(
    createElement(DiskHealthPanel, {
      initialReport: withAlertFirst,
    })
  );

  assert.match(html, /SATA3 512GB SSD/);
  assert.match(html, /NE-256/);
  assert.match(html, /92%/);
  assert.match(html, /1\.920 vezes/);
  assert.match(html, /17\.461 h/);
  assert.match(html, /Sensores fora do padrão detectados/);
  assert.match(html, /Setores Realocados/);
  assert.match(html, /Erros CRC UltraDMA/);
  assert.match(html, /<progress/);
  assert.match(html, /<table/);
});
