import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PROFILE } from "../src/data/defaultProfile.ts";
import { mergeProfileWithDefaults } from "../src/lib/profileMerge.ts";
import type { UserProfile } from "../src/types.ts";

function oldProfile(): UserProfile {
  return {
    ...DEFAULT_PROFILE,
    version: 7,
    appliedTweaks: ["dark-mode"],
    apps: [
      { id: "medal", name: "Medal", description: "", category: "Comunicação & Mídia", sourceType: "winget", wingetId: "MedalB.V.Medal", tags: [] },
      { id: "meu-app", name: "Meu App", description: "", category: "Rede & Utilitários", sourceType: "winget", wingetId: "Eu.MeuApp", tags: [] },
    ],
    customFiles: [
      {
        id: "file-gitconfig",
        name: "git",
        category: "Dotfiles",
        description: "",
        actionType: "write_file",
        targetDir: "D:\\home",
        fileName: ".gitconfig",
        fileContent: "[user]\n\tname = eu\n",
      },
    ],
  };
}

test("perfil antigo recebe as correções do catálogo e mantém o que é do usuário", () => {
  const merged = mergeProfileWithDefaults(oldProfile(), DEFAULT_PROFILE);
  assert.equal(merged.version, DEFAULT_PROFILE.version);
  const medal = merged.apps.find((a) => a.id === "medal");
  assert.equal(medal?.sourceType, "url_page");
  assert.ok(merged.apps.some((a) => a.id === "meu-app"), "app próprio preservado");
  assert.ok(merged.apps.some((a) => a.id === "rustup"), "app novo do catálogo incluído");
  assert.deepEqual(merged.appliedTweaks, ["dark-mode"]);
  const git = merged.customFiles.find((f) => f.id === "file-gitconfig");
  assert.equal(git?.actionType, "merge_ini");
  assert.equal(git?.targetDir, "D:\\home");
  assert.equal(git?.fileContent, "[user]\n\tname = eu\n");
});

test("perfil atual volta como está: edições mantidas e itens apagados não reaparecem", () => {
  const current: UserProfile = {
    ...DEFAULT_PROFILE,
    apps: DEFAULT_PROFILE.apps
      .filter((a) => a.id !== "blender")
      .map((a) => (a.id === "steam" ? { ...a, description: "editado" } : a)),
  };
  const merged = mergeProfileWithDefaults(current, DEFAULT_PROFILE);
  assert.equal(merged.apps.find((a) => a.id === "steam")?.description, "editado");
  assert.ok(!merged.apps.some((a) => a.id === "blender"), "app apagado pelo usuário não volta");
  assert.equal(merged.apps.length, DEFAULT_PROFILE.apps.length - 1);
});

test("catálogo não tem ids duplicados e winget aponta para ids válidos", () => {
  const ids = DEFAULT_PROFILE.apps.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const a of DEFAULT_PROFILE.apps) {
    if (a.sourceType === "winget") assert.ok(a.wingetId && a.wingetId.trim(), `${a.id} sem wingetId`);
    if (a.sourceType === "url_page") assert.ok(a.directUrl?.startsWith("https://"), `${a.id} sem URL`);
    if (a.sourceType === "github") assert.ok(a.githubRepo, `${a.id} sem repo`);
  }
});
