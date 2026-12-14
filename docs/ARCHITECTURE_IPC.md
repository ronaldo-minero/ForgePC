# Arquitetura, Ponte IPC (Tauri) e Convenções

## Fluxo de Dados (Frontend ↔ Backend)

```
React Component (*.tsx)
        │  (chama função tipada)
        ▼
src/lib/tauriBridge.ts   ◄── tipos em src/types.ts
        │  invoke("cmd") / listen("event")
        ▼
src-tauri/src/lib.rs     ◄── structs em src-tauri/src/models.rs
        │  (operações bloqueantes rodam em tokio::task::spawn_blocking)
        ▼
Módulo de domínio (storage_scanner.rs, drivers_bios.rs, system_ops.rs, ...)
        │  app.emit("event", payload)
        ▼
Windows OS (Win32 FFI / PowerShell CIM / WUA COM / Winget / HTTP APIs)
```

### Regras de Ouro ao Adicionar uma Nova Feature

1. **Structs sincronizadas**: Toda struct nova em `src-tauri/src/models.rs` deve ter `#[serde(rename_all = "camelCase")]` e seu espelho exato em `src/types.ts`.
2. **Sem chamadas `invoke` soltas em componentes**: Toda comunicação com o Rust deve passar por `src/lib/tauriBridge.ts` (com fallback amigável quando `!isTauriEnv()`).
3. **Nunca travar a thread principal do Tauri**: Qualquer operação de disco, PowerShell, Win32 lenta ou rede síncrona deve rodar em `tokio::task::spawn_blocking(...)` ou `async fn`.
4. **Ocultar janelas de console**: Todo `Command::new(...)` no Windows deve aplicar `.creation_flags(CREATE_NO_WINDOW)` (`0x08000000`) para nunca piscar janelas pretas do CMD/PowerShell.
5. **Logs no ConsoleDrawer**: Use `crate::system_ops::emit_log(&app, level, source, message)` (`level`: `"info" | "success" | "warn" | "error"`).

---

## Eventos em Tempo Real (`emit` → `listen`)

| Evento | Emissor (Rust) | Consumidor (Frontend) | Payload |
| :--- | :--- | :--- | :--- |
| `task-log` | `system_ops::emit_log` (usado por todos os módulos) | `App.tsx` → `ConsoleDrawer.tsx` | `TaskLogEvent` |
| `hardware-changed` | `device_watcher.rs` | `App.tsx` (re-escaneia hardware + baterias) | `()` |
| `storage-scan-progress` | `storage_scanner.rs` (a cada ~220ms) | `StorageTab.tsx` (treemap ao vivo) | `StorageScanProgress` |
| `driver-download-progress` | `drivers_bios.rs` | `UpdaterTab.tsx` (barra de progresso) | `DriverDownloadProgress` |
| `self-update-progress` | `self_updater.rs` | `UpdaterTab.tsx` | `SelfUpdateProgress` |
| `plugin-download-progress` | `plugins_manager.rs` | `SettingsTab.tsx` | `PluginDownloadProgress` |

---

## Mapa de Comandos Tauri (`#[tauri::command]`)

Todos registrados em `src-tauri/src/lib.rs`:

### Sistema, Perfil & Hardware
- `get_app_version`, `get_windows_username`, `get_portable_paths`
- `load_profile_json`, `save_profile_json`, `fetch_remote_profile`, `export_profile_to_file`, `read_text_file`
- `get_hardware_info`, `get_mouse_battery`, `get_peripheral_batteries`
- `relaunch_as_admin`, `open_folder`, `check_path_exists`

### Armazenamento (SpaceSniffer) — `storage_scanner.rs`
- `list_storage_drives` — lista volumes com capacidade real via Win32 `kernel32`
- `scan_storage_disk(root_path, force_rescan)` — varredura paralela + cache em memória (`SCANS_CACHE`)
- `cancel_storage_scan` — cancela varredura ativa via `AtomicBool`
- `get_storage_subtree(scan_root, target_path, max_depth, search_query, category_filter, min_size_bytes)` — consulta instantânea em memória para zoom, filtros, maiores arquivos e estatísticas
- `delete_storage_items(scan_root, paths, permanent)` — Lixeira (`SHFileOperationW`) ou exclusão direta, com validação `classify_protection` e atualização instantânea da árvore em memória
- `reveal_storage_in_explorer(path)` — abre `explorer.exe /select,<path>`
- `empty_storage_recycle_bin(drive_root)` — esvazia Lixeira via `SHEmptyRecycleBinW`

### Drivers, BIOS & Atualizador — `drivers_bios.rs` / `self_updater.rs` / `system_ops.rs`
- `scan_drivers_and_bios` — lê BIOS/UEFI/Secure Boot/TPM + consulta em paralelo WUA COM (`Type='Driver'`), API oficial NVIDIA WHQL e API oficial ASUS BIOS
- `install_windows_driver_updates(update_ids)` — baixa e instala drivers/firmware via WUA COM (requer Admin)
- `download_and_run_driver_installer(driver_id, name, url, version)` — baixa instalador oficial com progresso e executa
- `check_self_update`, `apply_self_update` (sem argumentos: usa o alvo validado da última checagem), `take_post_update_version` — auto-atualização do ForgePC via `latest.json` da Release (SHA256 + rollback)
- `check_winget_upgrades`, `upgrade_winget_app` — atualizador de pacotes via `winget`

### Aplicativos, Arquivos & Skills — `system_ops.rs`
- `check_installed_winget`, `install_app`, `preview_github_latest`
- `apply_game_action`, `apply_custom_file`
- `list_installed_ai_skills`, `install_ai_skill`

### Otimização & Performance — `perf_monitor.rs` / `startup_manager.rs` / `dns_bench.rs` / `system_ops.rs`
- `get_live_perf_snapshot`, `optimize_ram_now`
- `start_perf_stream(intervalMs)` → devolve a geração; uma thread lê os sensores e emite o evento `perf-snapshot` a cada `intervalMs` (padrão 1000 ms). `stop_perf_stream(generation)` só para se ainda for a mesma geração (um stop atrasado não derruba a stream nova). No front, use `subscribePerfStream(cb)` do `tauriBridge.ts`.
- `list_startup_items`, `toggle_startup_item`
- `get_active_dns`, `run_dns_benchmark`, `apply_dns_servers`, `reset_dns_dhcp`
- `create_restore_point`, `run_tweak`

### Jogos (FiveM / GTA V & VALORANT) — `fivem_*.rs` / `display_nvidia.rs` / `plugins_manager.rs`
- `get_fivem_plugin_status`, `install_fivem_plugin`, `import_fivem_plugin_file`, `uninstall_fivem_plugin`
- `get_fivem_graphics_status`, `apply_fivem_graphics_preset`
- `get_ks_graphic_status`, `install_ks_iksi`, `remove_ks_iksi`, `install_ks_iksm`, `remove_ks_iksm`, `install_sound_mod`, `restore_original_sound`
- `get_fivem_cache_status`, `clean_fivem_cache`
- `get_reshade_status`, `install_reshade`, `remove_reshade`, `save_reshade_config`
- `get_fivem_keybinds_status`, `get_ronaldo_keybinds_preset`, `save_fivem_keybinds`, `restore_fivem_keybinds_backup`
- `get_medal_status`, `save_medal_config(config, restartMedal)`, `restore_medal_backup(which: "last" | "original")`, `open_medal` — configurador do Medal.tv (`medal_config.rs`). Lê e grava o SQLite do Medal (`%APPDATA%\\Medal\\medal-<userId>.db`, tabela `key_values` em JSONB via `json()`/`jsonb()`), só com o Medal fechado e só as chaves que mudaram; faz backup em `ForgePC_Data/backups/medal/` antes de gravar.
- `get_valorant_display_status`, `setup_nvidia_1568_and_fullscreen`, `setup_nvidia_custom_resolution`, `switch_primary_resolution`, `open_nvidia_control_panel`

---

## Convenções de UI (Obsidian Monochrome)

- **Fundo base**: `#050505` com grade sutil `.bg-obsidian-grid`.
- **Cards**: usar `<SpotlightCard>` (classe `.mono-card`) com bordas `border-white/[0.085]` e `rounded-xl` / `rounded-2xl`.
- **Botões**:
  - Primário: `.btn-mono-primary` (branco alto contraste `#fafafa`, texto preto).
  - Secundário: `.btn-mono-secondary` (translúcido escuro com borda sutil).
  - Destrutivo/Atenção: acentos calibrados `rose-500/15` (perigo), `amber-500/15` (aviso/BIOS/pastas), `emerald-500/15` (sucesso/seguro/livre).
- **Tipografia numérica**: usar sempre `font-mono-code tabular-nums` em tamanhos, versões, porcentagens e métricas para evitar saltos visuais.
- **Idioma da UI e logs**: Português do Brasil (PT-BR).
