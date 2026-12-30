# Guia de Build, Testes, Empacotamento e Releases

## 1. Desenvolvimento Local e Validação

Requisitos: **Node.js 20+**, **Rust (`cargo`, toolchain MSVC)**, **Visual Studio 2022 Build Tools** (workload `VCTools` + Windows 11 SDK 26100) e **WebView2 Runtime** (nativo no Windows 10/11). Comandos `winget` para montar o ambiente do zero estão no `README.md` (seção Desenvolvimento).

```powershell
# Instalar dependências frontend
npm install

# Rodar app desktop em modo desenvolvimento (hot-reload React + compila Rust)
npm run tauri dev

# Validação completa antes de commitar ou empacotar
npm run build
npm test
cargo test --manifest-path "src-tauri/Cargo.toml" --lib
```

> Os testes automatizados cobrem a camada React/TS (`tests/fivemCitizens.test.ts` e `tests/verifiedOptimizations.test.ts` via `node:test`) e a camada Rust (`fivem_citizens`, `quick_cleanup`, `verified_optimizations`, `medal_config`, `mouse_battery`, `win_notify`, `tweaks` e `perf_monitor`).

---

## 2. Build de Produção (`ForgePC.exe` + `latest.json`)

> **Importante:** Feche o `ForgePC.exe` antes de empacotar, senão o `pack-exe.ps1` detectará o processo ativo (`FORGEPC_IS_RUNNING`) e não sobrescreverá o executável.

```powershell
# 1. Compila frontend (tsc + vite build) e binário release Rust otimizado (LTO)
npm run tauri -- build

# 2. Copia o binário leve (~7,36 MB) para ForgePC.exe e gera latest.json na raiz
powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1" -Notes "Resumo curto da versão"
```

### Modo Leve, Plugins Sob Demanda vs Modo Monolítico
- **Padrão (Recomendado — ~7,36 MB):** `pack-exe.ps1` gera o executável leve (inclui SQLite embutido `rusqlite` para o configurador do Medal.tv). Os pacotes grandes do FiveM ficam hospedados em GitHub Releases separadas (publicadas com `--latest=false` para nunca sobrescrever `releases/latest` do auto-updater) e são baixados sob demanda pelo usuário:
  - **`plugins-fivem-v1`:** `ks_graphic_v3.zip` (~421 MB) — Mods KS (`iKsI`/`iKsM`), Mod de Som Paintball e ReShade (`iKsR`), salvos em `ForgePC_Data/plugins/fivem_pack.zip`.
  - **`plugins-fivem-citizens-v1`:** pacotes individuais de Citizen baixados sob demanda com validação SHA-256 e salvos em `ForgePC_Data/plugins/citizens/`:
    - `citizen_ks_v3.zip` (5,67 MB — Ks Graphic V3 `iKsC`, Modo Bonito)
    - `citizen_priv_psiu.zip` (39,66 MB — `@priv psiu` / `@silvathek1ng`, Modo Batata)
    - `citizen_massinha_catatau.zip` (184,80 MB — Citizen Massinha muito leve by catatau, Modo Batata)
- **Monolítico (Opcional — ~428 MB):** `powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1" -IncludeEmbeddedFivem` anexa `src-tauri/assets/fivem/ks_graphic_v3.zip` ao final do PE com assinatura `FGPCZIP1`.

---

## 3. Como Funciona o Auto-Atualizador para Usuários

Atualização **automática e obrigatória na abertura** (`src-tauri/src/self_updater.rs` + `IntroSplash.tsx`):

1. **Checagem**: lê `https://github.com/ronaldo-minero/ForgePC/releases/latest/download/latest.json?t=<nonce>` (link de download, **sem o limite de 60 req/h da API REST**; o `?t=` evita o cache de alguns minutos do redirecionamento `latest` logo após uma Release), com 1 retry. Se a Release não tiver `latest.json`, cai para a API REST e usa o `digest` SHA-256 do asset `ForgePC.exe`.
2. **Comparação**: `CARGO_PKG_VERSION` vs `version` do manifesto (semver).
3. **Download automático** (sem clique) ao lado do `.exe` atual como `ForgePC.update.tmp`, conferindo tamanho, **SHA-256** e cabeçalho `MZ`. A URL vem só do Rust (o frontend não escolhe o que é baixado).
4. **Troca**: renomeia o `.exe` em execução para `ForgePC.old.exe` (Windows permite), move o novo para o lugar e o inicia com `--forgepc-updated-from=<versão>`. Se o novo processo fechar nos primeiros 2,5s, a troca é desfeita (rollback).
5. **Na abertura da nova versão**: `finish_pending_update` apaga `.old.exe`/temporários e a UI mostra o toast "ForgePC atualizado".
- Pular a intro (Esc/Enter/clique) **não pula a checagem**, só acelera até o resultado.
- Sem internet / GitHub fora: o app abre normalmente e tenta de novo na próxima abertura.
- Pasta protegida (ex.: Program Files): a splash oferece **Atualizar como Administrador**.
- O repositório **precisa permanecer público (`PUBLIC`)**.

---

## 4. Checklist para Publicar uma Nova Versão (ex.: `v1.8.0`)

Conforme definido em [`AGENTS.md`](../AGENTS.md):

1. **Testar primeiro:**
   ```powershell
   npm run build
   npm test
   cargo test --manifest-path "src-tauri/Cargo.toml" --lib
   ```
2. **Atualizar a versão semver nos 5 locais:**
   - `package.json` (`"version": "X.Y.Z"`)
   - `src-tauri/Cargo.toml` (`version = "X.Y.Z"`)
   - `src-tauri/tauri.conf.json` (`"version": "X.Y.Z"`)
   - Fallbacks de preview em `src/App.tsx` e `src/lib/tauriBridge.ts` (`"vX.Y.Z"`)
3. **Criar commit limpo** em Conventional Commits contendo apenas arquivos do projeto (nunca incluir `.claude/`, `ForgePC.exe`, `ForgePC_Data/`, `dist/` ou `latest.json`).
4. **Compilar e empacotar:**
   ```powershell
   npm run tauri -- build
   powershell -ExecutionPolicy Bypass -File ".\scripts\pack-exe.ps1" -Notes "Resumo da atualização..."
   ```
5. **Publicar Release no GitHub** com `ForgePC.exe` **e** `latest.json` anexados (a tag precisa ser `v<versão do Cargo.toml>`):
   ```powershell
   gh release create vX.Y.Z ".\ForgePC.exe" ".\latest.json" --repo ronaldo-minero/ForgePC --title "ForgePC vX.Y.Z" --notes "Notas da atualização..."
   ```
6. **Validar o endpoint do auto-updater:**
   ```powershell
   Invoke-RestMethod -Uri "https://github.com/ronaldo-minero/ForgePC/releases/latest/download/latest.json"
   ```
7. **Git push:** aguardar confirmação explícita do dono do projeto antes de executar `git push`.

---

## 5. Notas Operacionais Importantes

- **Versionamento Git (`AGENTS.md`)**: dentro do repositório ForgePC, commits limpos e lançamentos de Release para o auto-updater são autorizados ao finalizar alterações prontas e testadas; **`git push` sempre aguarda confirmação explícita do usuário**.
- **Limitações de fabricantes na BIOS**:
  - **ASUS**: possui API JSON pública (`GetPDBIOS`) consultada diretamente pelo `drivers_bios.rs`.
  - **Windows Update UEFI Capsule**: detecta atualizações oficiais de BIOS/Firmware entregues via Windows Update (Dell, Lenovo, HP, Surface, placas modernas compatíveis).
  - **Gigabyte / MSI / ASRock**: páginas web usam proteção WAF/bot-check; o ForgePC nunca tenta burlar proteções, exibindo versão/data/idade exata da BIOS + botão direto para a página oficial já filtrada pelo modelo limpo da placa.
- **Privilégios de Administrador**:
  - Operações de leitura (hardware, treemap de disco, consulta de BIOS/drivers, status de otimizações) e ajustes em `HKCU` ou arquivos `.ini`/`.conf` funcionam sem Admin.
  - Instalar drivers via Windows Update (WUA), aplicar ajustes em `HKLM`/serviços (`HAGS`, `PowerThrottling`, `FTH`, `SysMain`, `DeliveryOptimization`, `Fast Startup`), configurar DNS e criar Ponto de Restauração exigem Admin (botão **Admin** na `TitleBar` eleva o app via UAC).
