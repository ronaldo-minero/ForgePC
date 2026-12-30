import type { DiskSmartReport, SmartAttribute, SmartStatus } from "../types";

export type SmartFilterMode = "all" | "issues";
export type SmartRawFormat = "dec" | "hex";

export function formatPowerOnHours(hours?: number | null): string {
  if (hours == null || !Number.isFinite(hours) || hours < 0) return "—";
  const rounded = Math.floor(hours);
  const days = Math.floor(rounded / 24);
  if (days >= 365) {
    const years = (days / 365).toFixed(1).replace(".", ",");
    return `${rounded.toLocaleString("pt-BR")} h (~${years} anos)`;
  }
  if (days >= 2) {
    return `${rounded.toLocaleString("pt-BR")} h (${days.toLocaleString("pt-BR")} dias)`;
  }
  return `${rounded.toLocaleString("pt-BR")} h`;
}

export function formatPowerCycles(count?: number | null): string {
  if (count == null || !Number.isFinite(count) || count < 0) return "—";
  return `${Math.floor(count).toLocaleString("pt-BR")} vezes`;
}

export function formatDataVolumeGb(gb?: number | null): string {
  if (gb == null || !Number.isFinite(gb) || gb < 0) return "—";
  if (gb >= 1024) {
    return `${(gb / 1024).toFixed(2).replace(".", ",")} TB`;
  }
  if (gb >= 10) {
    return `${gb.toFixed(1).replace(".", ",")} GB`;
  }
  return `${gb.toFixed(2).replace(".", ",")} GB`;
}

export function formatRotationRate(rpm?: number | null, mediaType?: string): string {
  if (rpm != null && rpm > 100) return `${rpm.toLocaleString("pt-BR")} RPM`;
  if (rpm === 0 || (mediaType && mediaType.toUpperCase().includes("SSD"))) {
    return "SSD (Estado Sólido)";
  }
  return mediaType || "—";
}

export interface SmartStatusStyle {
  label: string;
  dotClass: string;
  badgeClass: string;
  textClass: string;
  barColor: string;
  rowClass: string;
}

export function getSmartStatusStyle(status: SmartStatus | string): SmartStatusStyle {
  switch (status) {
    case "bad":
      return {
        label: "Crítico",
        dotClass: "bg-rose-400 shadow-[0_0_10px_rgba(251,113,133,0.85)]",
        badgeClass: "bg-rose-500/15 text-rose-300 border-rose-400/40",
        textClass: "text-rose-300",
        barColor: "#fb7185",
        rowClass: "bg-rose-500/[0.08] hover:bg-rose-500/[0.13]",
      };
    case "caution":
      return {
        label: "Alerta",
        dotClass: "bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.85)]",
        badgeClass: "bg-amber-500/15 text-amber-300 border-amber-400/40",
        textClass: "text-amber-300",
        barColor: "#fbbf24",
        rowClass: "bg-amber-500/[0.07] hover:bg-amber-500/[0.12]",
      };
    case "good":
      return {
        label: "Saudável",
        dotClass: "bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.75)]",
        badgeClass: "bg-sky-500/15 text-sky-300 border-sky-400/35",
        textClass: "text-sky-300",
        barColor: "#38bdf8",
        rowClass: "hover:bg-white/[0.03]",
      };
    default:
      return {
        label: "Desconhecido",
        dotClass: "bg-zinc-500",
        badgeClass: "bg-white/[0.05] text-zinc-400 border-white/[0.12]",
        textClass: "text-zinc-400",
        barColor: "#71717a",
        rowClass: "hover:bg-white/[0.03]",
      };
  }
}

export function statusSeverityRank(status: SmartStatus | string): number {
  if (status === "bad") return 3;
  if (status === "caution") return 2;
  if (status === "good") return 1;
  return 0;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function filterAndSortSmartAttributes(
  attributes: SmartAttribute[],
  options: {
    mode: SmartFilterMode;
    query?: string;
    issuesFirst?: boolean;
  }
): SmartAttribute[] {
  const q = normalizeText((options.query ?? "").trim());
  const filtered = attributes.filter((attr) => {
    if (options.mode === "issues" && attr.status !== "bad" && attr.status !== "caution") {
      return false;
    }
    if (!q) return true;
    const hay = normalizeText(
      `${attr.id} ${attr.name} ${attr.displayValue} ${attr.issueReason ?? ""}`
    );
    return hay.includes(q);
  });

  if (!options.issuesFirst) return filtered;

  return [...filtered].sort((a, b) => {
    const rankDiff = statusSeverityRank(b.status) - statusSeverityRank(a.status);
    if (rankDiff !== 0) return rankDiff;
    return 0;
  });
}

export function formatRawValue(attr: SmartAttribute, format: SmartRawFormat): string {
  if (format === "hex") return attr.rawHex;
  return attr.rawValue.toLocaleString("pt-BR");
}

export function maskSerial(serial?: string | null, hide = false): string {
  if (!serial) return "—";
  if (!hide) return serial;
  if (serial.length <= 4) return "••••";
  return `${serial.slice(0, 2)}${"•".repeat(Math.min(10, serial.length - 4))}${serial.slice(-2)}`;
}

export function buildCrystalDiskTextReport(disk: DiskSmartReport, hideSerial = false): string {
  const lines: string[] = [
    `=== ForgePC S.M.A.R.T. Report (${disk.model}) ===`,
    `Unidade       : ${disk.driveLetters.length > 0 ? disk.driveLetters.join(" ") : disk.devicePath} (${disk.sizeGb.toFixed(1)} GB)`,
    `Saúde         : ${disk.healthLabel}${disk.healthPercent != null ? ` (${disk.healthPercent}%)` : ""}`,
    `Temperatura   : ${disk.temperatureC != null ? `${disk.temperatureC} °C` : "N/D"}`,
    `Ciclos        : ${formatPowerCycles(disk.powerOnCount)}`,
    `Horas Ligado  : ${formatPowerOnHours(disk.powerOnHours)}`,
    `Interface     : ${disk.interfaceLabel} · ${disk.mediaType}`,
    `Firmware      : ${disk.firmware ?? "—"}`,
    `Nº de Série   : ${maskSerial(disk.serialNumber, hideSerial)}`,
  ];

  if (disk.totalHostReadsGb != null) {
    lines.push(`Leituras Host : ${formatDataVolumeGb(disk.totalHostReadsGb)}`);
  }
  if (disk.totalHostWritesGb != null) {
    lines.push(`Escritas Host : ${formatDataVolumeGb(disk.totalHostWritesGb)}`);
  }
  if (disk.alerts.length > 0) {
    lines.push("", "--- Sensores com Alerta / Erro ---");
    for (const a of disk.alerts) lines.push(`! ${a}`);
  }
  if (disk.attributes.length > 0) {
    lines.push("", "ID  | Status   | Cur | Wrs | Thr | Raw (HEX)    | Sensor / Leitura");
    lines.push("----+----------+-----+-----+-----+--------------+--------------------------------");
    for (const attr of disk.attributes) {
      const st = getSmartStatusStyle(attr.status).label.padEnd(8, " ");
      const cur = (attr.current != null ? String(attr.current) : "--").padStart(3, " ");
      const wrs = (attr.worst != null ? String(attr.worst) : "--").padStart(3, " ");
      const thr = (attr.threshold != null ? String(attr.threshold) : "--").padStart(3, " ");
      lines.push(
        `${attr.id.padEnd(3, " ")} | ${st} | ${cur} | ${wrs} | ${thr} | ${attr.rawHex} | ${attr.name} => ${attr.displayValue}`
      );
    }
  }
  return lines.join("\n");
}
