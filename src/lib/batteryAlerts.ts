import type { BatteryAlertSettings, MouseBatteryInfo, PeripheralBatteries } from "../types";

export type PeripheralKind = "mouse" | "headset" | "controller";

export const BATTERY_ALERT_MIN = 5;
export const BATTERY_ALERT_MAX = 50;
const HYSTERESIS_PERCENT = 5;

export const DEFAULT_BATTERY_ALERTS: BatteryAlertSettings = {
  enabled: true,
  lowThreshold: 20,
  notifyFull: false,
  sound: true,
  mouse: true,
  headset: true,
  controller: true,
};

export function normalizeBatteryAlerts(
  saved?: Partial<BatteryAlertSettings> | null
): BatteryAlertSettings {
  const rawThreshold =
    typeof saved?.lowThreshold === "number" && Number.isFinite(saved.lowThreshold)
      ? Math.round(saved.lowThreshold)
      : DEFAULT_BATTERY_ALERTS.lowThreshold;

  return {
    enabled: typeof saved?.enabled === "boolean" ? saved.enabled : DEFAULT_BATTERY_ALERTS.enabled,
    lowThreshold: Math.min(BATTERY_ALERT_MAX, Math.max(BATTERY_ALERT_MIN, rawThreshold)),
    notifyFull:
      typeof saved?.notifyFull === "boolean" ? saved.notifyFull : DEFAULT_BATTERY_ALERTS.notifyFull,
    sound: typeof saved?.sound === "boolean" ? saved.sound : DEFAULT_BATTERY_ALERTS.sound,
    mouse: typeof saved?.mouse === "boolean" ? saved.mouse : DEFAULT_BATTERY_ALERTS.mouse,
    headset: typeof saved?.headset === "boolean" ? saved.headset : DEFAULT_BATTERY_ALERTS.headset,
    controller:
      typeof saved?.controller === "boolean" ? saved.controller : DEFAULT_BATTERY_ALERTS.controller,
  };
}

export interface DeviceAlertMemory {
  deviceName: string;
  lowNotified: boolean;
  fullNotified: boolean;
  /** Evita avisar "100% carregado" na abertura do app caso o periférico já esteja no cabo em 100%. */
  sawChargingBelowFull: boolean;
}

export type BatteryAlertMemoryMap = Partial<Record<PeripheralKind, DeviceAlertMemory>>;

export interface PendingWindowsAlert {
  kind: PeripheralKind;
  title: string;
  body: string;
  tag: string;
  silent: boolean;
}

const KIND_LABELS: Record<PeripheralKind, string> = {
  mouse: "Mouse",
  headset: "Headset",
  controller: "Controle",
};

const KINDS: PeripheralKind[] = ["mouse", "headset", "controller"];

/**
 * Avalia leituras de bateria e devolve notificações que devem ser enviadas ao Windows,
 * atualizando `memory` com histerese (+5%) para evitar avisos repetidos.
 */
export function evaluateBatteryAlerts(
  batteries: PeripheralBatteries,
  settings: BatteryAlertSettings,
  memory: BatteryAlertMemoryMap
): PendingWindowsAlert[] {
  const out: PendingWindowsAlert[] = [];

  for (const kind of KINDS) {
    const info: MouseBatteryInfo | null = batteries[kind];
    if (!info || !info.connected) continue;

    let mem = memory[kind];
    if (!mem || mem.deviceName !== info.deviceName) {
      mem = {
        deviceName: info.deviceName,
        lowNotified: false,
        fullNotified: false,
        sawChargingBelowFull: info.charging && info.percent < 100,
      };
      memory[kind] = mem;
    }

    // Atualiza estado de carregamento e histerese mesmo se alerta estiver desativado
    if (info.charging) {
      mem.lowNotified = false;
      if (info.percent < 100) {
        mem.sawChargingBelowFull = true;
        mem.fullNotified = false;
      }
    } else {
      mem.sawChargingBelowFull = false;
      mem.fullNotified = false;
      if (info.percent >= Math.min(100, settings.lowThreshold + HYSTERESIS_PERCENT)) {
        mem.lowNotified = false;
      }
    }

    if (!settings.enabled || !settings[kind]) continue;

    const kindLabel = KIND_LABELS[kind];
    const connSuffix = info.connection ? ` (${info.connection})` : "";

    // 1. Alerta de bateria baixa (desconectado do carregador)
    if (!info.charging && info.percent <= settings.lowThreshold && !mem.lowNotified) {
      mem.lowNotified = true;
      const isCritical = info.percent <= Math.min(10, Math.floor(settings.lowThreshold / 2));
      out.push({
        kind,
        title: isCritical
          ? `${kindLabel} em nível crítico (${info.percent}%)`
          : `${kindLabel} com bateria baixa (${info.percent}%)`,
        body: `${info.deviceName}${connSuffix} chegou a ${info.percent}% de bateria. Conecte o cabo para carregar.`,
        tag: kind,
        silent: !settings.sound,
      });
    }

    // 2. Alerta de carga completa (opcional)
    if (
      settings.notifyFull &&
      info.charging &&
      info.percent >= 100 &&
      mem.sawChargingBelowFull &&
      !mem.fullNotified
    ) {
      mem.fullNotified = true;
      out.push({
        kind,
        title: `${kindLabel} carregado (100%)`,
        body: `${info.deviceName} atingiu 100% de carga. Já pode desconectar o cabo.`,
        tag: kind,
        silent: !settings.sound,
      });
    }
  }

  return out;
}
