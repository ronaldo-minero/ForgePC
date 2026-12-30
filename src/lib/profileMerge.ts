import type { CustomFileTask, UserProfile } from "../types";

function byId<T extends { id: string }>(list: T[]): Map<string, T> {
  return new Map(list.map((item) => [item.id, item]));
}

/**
 * Junta o perfil salvo (profile.json) com o catálogo embutido no .exe.
 *
 * - Perfil de versão antiga: os itens do catálogo padrão substituem os salvos com o mesmo id
 *   (é assim que correções de winget/links chegam a quem restaurou um profile.json antigo).
 *   Nos arquivos personalizados, o conteúdo e a pasta capturados pelo usuário são mantidos.
 * - Perfil da versão atual ou mais nova: volta exatamente como está (itens que o usuário apagou
 *   não reaparecem a cada abertura).
 * - Em ambos os casos, apps/arquivos/jogos criados pelo usuário e os tweaks aplicados são preservados.
 */
export function mergeProfileWithDefaults(saved: UserProfile, defaults: UserProfile): UserProfile {
  const migrating = (saved.version ?? 0) < defaults.version;
  if (!migrating) {
    return { ...saved, medalPreset: saved.medalPreset ?? defaults.medalPreset };
  }

  const defaultAppIds = new Set(defaults.apps.map((a) => a.id));
  const apps = [...defaults.apps, ...(saved.apps ?? []).filter((a) => !defaultAppIds.has(a.id))];

  const savedFiles = byId(saved.customFiles ?? []);
  const defaultFileIds = new Set(defaults.customFiles.map((f) => f.id));
  const customFiles: CustomFileTask[] = [
    ...defaults.customFiles.map((def) => {
      const prev = savedFiles.get(def.id);
      if (!prev) return def;
      return {
        ...def,
        targetDir: prev.targetDir || def.targetDir,
        fileContent: prev.fileContent ?? def.fileContent,
      };
    }),
    ...(saved.customFiles ?? []).filter((f) => !defaultFileIds.has(f.id)),
  ];

  const savedGames = byId(saved.games ?? []);
  const games = [...(saved.games ?? []), ...defaults.games.filter((g) => !savedGames.has(g.id))];

  return {
    ...saved,
    version: Math.max(saved.version ?? 0, defaults.version),
    apps,
    customFiles,
    games,
    appliedTweaks: saved.appliedTweaks ?? [],
    medalPreset: saved.medalPreset ?? defaults.medalPreset,
  };
}
