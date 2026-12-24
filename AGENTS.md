# Regras do Projeto ForgePC

## Versionamento e Lançamento Automático (Exceção local à regra global)

Neste projeto (**ForgePC**), o dono autorizou explicitamente **sempre commitar e sempre lançar novas versões para atualização automática** ao finalizar alterações prontas e testadas (sobrescrevendo a restrição global de `no-auto-commit.md` apenas dentro deste repositório):

1. **Testes e validação primeiro:** rodar `npm run build` (`tsc && vite build`) e `cargo test --manifest-path "src-tauri/Cargo.toml" --lib` antes de commitar ou empacotar.
2. **Versionamento semver:** ao preparar uma atualização nova, atualizar a versão em:
   - `package.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/tauri.conf.json`
   - Fallbacks de preview em `src/App.tsx` e `src/lib/tauriBridge.ts`
3. **Commit limpo:** fazer `git add` apenas dos arquivos do projeto (nunca incluir `.claude/`, `ForgePC.exe`, `ForgePC_Data/`, `dist/` ou `latest.json`) e criar commit em Conventional Commits.
4. **Lançamento da atualização (Auto-Updater):**
   - Compilar: `npm run tauri -- build`
   - Empacotar e gerar manifesto: `powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1" -Notes "..."`
   - Publicar a Release `vX.Y.Z` no GitHub (`ronaldo-minero/ForgePC`) com `ForgePC.exe` e `latest.json` anexados, e validar o endpoint `releases/latest/download/latest.json`.
5. **Git push:** aguardar confirmação do usuário antes de rodar `git push`, salvo se autorizado explicitamente.
