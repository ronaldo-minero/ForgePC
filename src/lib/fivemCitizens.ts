import type { FivemCitizenOption, FivemCitizenPackId, FivemCitizenPackInfo } from "../types";

export interface FivemCitizenChoiceDef {
  id: FivemCitizenOption;
  label: string;
  subtitle: string;
  replacesCitizen: boolean;
}

export const ULTRA_CITIZEN_CHOICES: readonly FivemCitizenChoiceDef[] = [
  {
    id: "ks_v3",
    label: "Citizen Ks Graphic V3 (iKsC)",
    subtitle: "Apaga a pasta citizen atual e instala a Citizen do Ks Graphic V3",
    replacesCitizen: true,
  },
  {
    id: "keep",
    label: "Manter Citizen atual",
    subtitle: "Aplica apenas o gta5_settings.xml (2K ULTRA) sem alterar a pasta citizen",
    replacesCitizen: false,
  },
];

export const LOW_CITIZEN_CHOICES: readonly FivemCitizenChoiceDef[] = [
  {
    id: "priv_psiu",
    label: "Citizen @priv psiu (@silvathek1ng)",
    subtitle: "Apaga a pasta citizen atual e instala a Citizen leve @priv psiu",
    replacesCitizen: true,
  },
  {
    id: "massinha_catatau",
    label: "Citizen Massinha muito leve (by catatau)",
    subtitle: "Apaga a pasta citizen atual e instala a Citizen Massinha by catatau",
    replacesCitizen: true,
  },
  {
    id: "keep",
    label: "Manter Citizen atual",
    subtitle: "Aplica apenas o gta5_settings.xml (FULL HD LOW) sem alterar a pasta citizen",
    replacesCitizen: false,
  },
];

export function formatInstalledCitizenLabel(installedId: string | undefined | null): string {
  switch (installedId) {
    case "ks_v3":
      return "Ks Graphic V3 (iKsC)";
    case "priv_psiu":
      return "@priv psiu (@silvathek1ng)";
    case "massinha_catatau":
      return "Massinha (by catatau)";
    case "custom":
      return "Padrão / Personalizada";
    case "missing":
      return "Ausente";
    default:
      return "Verificando...";
  }
}

export function formatCitizenStageText(stage: string, shortName: string): string {
  switch (stage) {
    case "downloading":
      return `Baixando ${shortName} do GitHub Releases...`;
    case "verifying":
      return `Validando integridade (SHA-256) de ${shortName}...`;
    case "replacing":
      return `Apagando citizen antiga e aplicando ${shortName}...`;
    case "done":
      return `${shortName} aplicada!`;
    default:
      return `Preparando ${shortName}...`;
  }
}

export function getApplyPresetButtonLabel(
  preset: "ultra" | "low",
  citizenOption: FivemCitizenOption,
  isApplying: boolean
): string {
  const presetName = preset === "ultra" ? "2K ULTRA" : "FULL HD LOW";
  if (isApplying) {
    return citizenOption === "keep"
      ? `Aplicando ${presetName}...`
      : `Aplicando ${presetName} + Citizen...`;
  }
  switch (citizenOption) {
    case "ks_v3":
      return `Aplicar ${presetName} + Citizen Ks V3`;
    case "priv_psiu":
      return `Aplicar ${presetName} + @priv psiu`;
    case "massinha_catatau":
      return `Aplicar ${presetName} + Massinha (catatau)`;
    case "keep":
    default:
      return `Aplicar ${presetName} (Manter Citizen)`;
  }
}

export function findPackInfo(
  packs: FivemCitizenPackInfo[] | undefined,
  id: FivemCitizenPackId
): FivemCitizenPackInfo | undefined {
  return packs?.find((p) => p.id === id);
}
