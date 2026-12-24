//! Ajustes do Windows (aba Otimização): aplicar/reverter e ler o estado REAL no sistema.
//!
//! Cada ajuste é um script PowerShell curto que mexe só em chaves de registro / powercfg
//! documentadas, e todos têm o caminho de volta (exceto a remoção de apps).

use crate::models::TaskResult;
use crate::system_ops::{emit_log, run_streaming_command};
use std::collections::HashMap;
use std::os::windows::process::CommandExt;
use std::process::Command;
use tauri::AppHandle;

const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Funções comuns. Erros viram saída com código 1 (`Stop`), o que o app mostra como falha
/// (normalmente falta de Administrador em chaves HKLM).
const PS_HELPERS: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function SetReg($p, $n, $v, $t = 'DWord') {
  if (-not (Test-Path -LiteralPath $p)) { New-Item -Path $p -Force | Out-Null }
  New-ItemProperty -LiteralPath $p -Name $n -Value $v -PropertyType $t -Force | Out-Null
}
function DelReg($p, $n) { Remove-ItemProperty -LiteralPath $p -Name $n -ErrorAction SilentlyContinue }
function BroadcastSetting($area = 'ImmersiveColorSet') {
  try {
    Add-Type -Namespace ForgeNotify -Name Native -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);' -ErrorAction SilentlyContinue
    $res = [UIntPtr]::Zero
    [void][ForgeNotify.Native]::SendMessageTimeout([IntPtr]0xffff, 0x001A, [UIntPtr]::Zero, $area, 2, 1000, [ref]$res)
  } catch {}
}
"#;

const POWER_HIGH_PERF: &str = r#"
$hp = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
powercfg -setactive $hp 2>$null
if ($LASTEXITCODE -ne 0) {
  $o = powercfg -duplicatescheme e9a42b02-d5df-448d-aa00-03f14749eb61 2>$null | Out-String
  if ($o -match '([0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})') {
    powercfg -setactive $Matches[1]
    if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou' }
  } else { throw 'Plano de alto desempenho indisponível neste PC.' }
}
"#;

/// Aplica/ajusta as animações do Windows na hora (SystemParametersInfo), sem precisar relogar.
fn animations_script(enable: bool) -> String {
    let (min_anim, flag, delay) = if enable { (1, 1, "400") } else { (0, 0, "0") };
    format!(
        r#"
Add-Type -Namespace Forge -Name Win -MemberDefinition '[DllImport("user32.dll", SetLastError=true)] public static extern bool SystemParametersInfo(uint a, uint b, IntPtr c, uint d);'
$info = [Runtime.InteropServices.Marshal]::AllocHGlobal(8)
[Runtime.InteropServices.Marshal]::WriteInt32($info, 0, 8)
[Runtime.InteropServices.Marshal]::WriteInt32($info, 4, {min_anim})
[void][Forge.Win]::SystemParametersInfo(0x0049, 8, $info, 3)
foreach ($a in 0x1003, 0x1005, 0x1013, 0x1015, 0x1017, 0x1043) {{
  [void][Forge.Win]::SystemParametersInfo($a, 0, [IntPtr]{flag}, 3)
}}
SetReg 'HKCU:\Control Panel\Desktop' 'MenuShowDelay' '{delay}' 'String'
Write-Output "Animações {estado}."
"#,
        min_anim = min_anim,
        flag = flag,
        delay = delay,
        estado = if enable { "restauradas" } else { "desativadas" }
    )
}

fn script_for(tweak_id: &str, revert: bool) -> Option<String> {
    let body: String = match (tweak_id, revert) {
        // ───────────── Desempenho & Jogos ─────────────
        ("mouse-accel-off", false) => r#"
SetReg 'HKCU:\Control Panel\Mouse' 'MouseSpeed' '0' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold1' '0' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold2' '0' 'String'
Write-Output 'Aceleração do mouse desativada (mira 1:1).'
"#.into(),
        ("mouse-accel-off", true) => r#"
SetReg 'HKCU:\Control Panel\Mouse' 'MouseSpeed' '1' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold1' '6' 'String'
SetReg 'HKCU:\Control Panel\Mouse' 'MouseThreshold2' '10' 'String'
Write-Output 'Aceleração padrão do mouse restaurada.'
"#.into(),

        ("ultimate-power", false) => format!("{}\nWrite-Output 'Plano de energia de alto desempenho ativado.'", POWER_HIGH_PERF),
        ("ultimate-power", true) => "powercfg -setactive 381b4222-f694-41f0-9685-ff5bb260df2e; if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou' }; Write-Output 'Plano Equilibrado restaurado.'".into(),

        ("game-mode", false) => r#"
SetReg 'HKCU:\Software\Microsoft\GameBar' 'AllowAutoGameMode' 1
SetReg 'HKCU:\Software\Microsoft\GameBar' 'AutoGameModeEnabled' 1
Write-Output 'Modo de Jogo do Windows ativado.'
"#.into(),
        ("game-mode", true) => r#"
SetReg 'HKCU:\Software\Microsoft\GameBar' 'AutoGameModeEnabled' 0
Write-Output 'Modo de Jogo do Windows desativado.'
"#.into(),

        ("disable-game-dvr", false) => r#"
SetReg 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled' 0
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled' 0
SetReg 'HKCU:\Software\Microsoft\GameBar' 'UseNexusForGameBarEnabled' 0
Write-Output 'Gravação em segundo plano do Xbox Game Bar desativada.'
"#.into(),
        ("disable-game-dvr", true) => r#"
SetReg 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled' 1
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled' 1
SetReg 'HKCU:\Software\Microsoft\GameBar' 'UseNexusForGameBarEnabled' 1
Write-Output 'Game Bar / captura restaurados.'
"#.into(),

        ("fullscreen-opt-off", false) => r#"
$p = 'HKCU:\System\GameConfigStore'
SetReg $p 'GameDVR_FSEBehaviorMode' 2
SetReg $p 'GameDVR_FSEBehavior' 2
SetReg $p 'GameDVR_HonorUserFSEBehaviorMode' 1
SetReg $p 'GameDVR_DXGIHonorFSEWindowsCompatible' 1
Write-Output 'Otimizações de tela cheia desativadas.'
"#.into(),
        ("fullscreen-opt-off", true) => r#"
$p = 'HKCU:\System\GameConfigStore'
SetReg $p 'GameDVR_FSEBehaviorMode' 0
DelReg $p 'GameDVR_FSEBehavior'
DelReg $p 'GameDVR_HonorUserFSEBehaviorMode'
DelReg $p 'GameDVR_DXGIHonorFSEWindowsCompatible'
Write-Output 'Otimizações de tela cheia restauradas.'
"#.into(),

        ("mmcss-games", false) => r#"
$p = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'
SetReg $p 'SystemResponsiveness' 0
SetReg $p 'NetworkThrottlingIndex' 0xffffffff
$g = "$p\Tasks\Games"
SetReg $g 'GPU Priority' 8
SetReg $g 'Priority' 6
SetReg $g 'Scheduling Category' 'High' 'String'
SetReg $g 'SFIO Priority' 'High' 'String'
Write-Output 'Prioridade multimídia para jogos aplicada.'
"#.into(),
        ("mmcss-games", true) => r#"
$p = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'
SetReg $p 'SystemResponsiveness' 20
SetReg $p 'NetworkThrottlingIndex' 10
$g = "$p\Tasks\Games"
SetReg $g 'GPU Priority' 8
SetReg $g 'Priority' 2
SetReg $g 'Scheduling Category' 'Medium' 'String'
SetReg $g 'SFIO Priority' 'Normal' 'String'
Write-Output 'Prioridade multimídia padrão restaurada.'
"#.into(),

        ("foreground-priority", false) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl' 'Win32PrioritySeparation' 38
Write-Output 'Prioridade do app em primeiro plano aumentada.'
"#.into(),
        ("foreground-priority", true) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl' 'Win32PrioritySeparation' 2
Write-Output 'Prioridade de CPU padrão restaurada.'
"#.into(),

        ("power-throttling-off", false) => r#"
SetReg 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' 'PowerThrottlingOff' 1
Write-Output 'Power Throttling desativado.'
"#.into(),
        ("power-throttling-off", true) => r#"
DelReg 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' 'PowerThrottlingOff'
Write-Output 'Power Throttling restaurado.'
"#.into(),

        ("usb-suspend-off", false) => r#"
powercfg -setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 0
if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou' }
powercfg -setactive SCHEME_CURRENT
Write-Output 'Suspensão seletiva de USB desativada (na tomada).'
"#.into(),
        ("usb-suspend-off", true) => r#"
powercfg -setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 1
if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou' }
powercfg -setactive SCHEME_CURRENT
Write-Output 'Suspensão seletiva de USB restaurada.'
"#.into(),

        ("disable-bg-apps", false) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications' 'GlobalUserDisabled' 1
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' 'BackgroundAppGlobalToggle' 0
Write-Output 'Apps da Microsoft Store não rodam mais em segundo plano.'
"#.into(),
        ("disable-bg-apps", true) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications' 'GlobalUserDisabled' 0
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' 'BackgroundAppGlobalToggle' 1
Write-Output 'Apps em segundo plano liberados novamente.'
"#.into(),

        ("disable-sticky-keys", false) => r#"
SetReg 'HKCU:\Control Panel\Accessibility\StickyKeys' 'Flags' '506' 'String'
SetReg 'HKCU:\Control Panel\Accessibility\ToggleKeys' 'Flags' '58' 'String'
SetReg 'HKCU:\Control Panel\Accessibility\Keyboard Response' 'Flags' '122' 'String'
Write-Output 'Teclas de Aderência (Shift 5x) e atalhos de acessibilidade desativados.'
"#.into(),
        ("disable-sticky-keys", true) => r#"
SetReg 'HKCU:\Control Panel\Accessibility\StickyKeys' 'Flags' '510' 'String'
SetReg 'HKCU:\Control Panel\Accessibility\ToggleKeys' 'Flags' '62' 'String'
SetReg 'HKCU:\Control Panel\Accessibility\Keyboard Response' 'Flags' '126' 'String'
Write-Output 'Teclas de Aderência restauradas ao padrão do Windows.'
"#.into(),

        ("audio-no-ducking", false) => r#"
SetReg 'HKCU:\Software\Microsoft\Multimedia\Audio' 'UserDuckingPreference' 3
Write-Output 'Windows configurado para NÃO reduzir o volume em chamadas (Discord/VOIP).'
"#.into(),
        ("audio-no-ducking", true) => r#"
SetReg 'HKCU:\Software\Microsoft\Multimedia\Audio' 'UserDuckingPreference' 1
Write-Output 'Redução automática de volume em chamadas restaurada (80%).'
"#.into(),

        // ───────────── Rede & Latência ─────────────
        ("network-no-nagle", false) => r#"
Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces' | ForEach-Object {
  SetReg $_.PSPath 'TcpAckFrequency' 1
  SetReg $_.PSPath 'TCPNoDelay' 1
}
Write-Output 'Algoritmo de Nagle desativado nas interfaces de rede.'
"#.into(),
        ("network-no-nagle", true) => r#"
Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces' | ForEach-Object {
  DelReg $_.PSPath 'TcpAckFrequency'
  DelReg $_.PSPath 'TCPNoDelay'
}
Write-Output 'Configuração TCP padrão restaurada.'
"#.into(),

        ("delivery-opt-off", false) => r#"
SetReg 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization' 'DODownloadMode' 0
Write-Output 'Windows Update não envia mais atualizações para outros PCs.'
"#.into(),
        ("delivery-opt-off", true) => r#"
DelReg 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization' 'DODownloadMode'
Write-Output 'Otimização de Entrega restaurada.'
"#.into(),

        // ───────────── Interface ─────────────
        ("disable-transparency", false) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' 'EnableTransparency' 0
Write-Output 'Efeitos de transparência desativados.'
"#.into(),
        ("disable-transparency", true) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' 'EnableTransparency' 1
Write-Output 'Efeitos de transparência ativados.'
"#.into(),

        ("disable-animations", false) => animations_script(false),
        ("disable-animations", true) => animations_script(true),

        ("startup-delay-off", false) => r#"
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec' 0
Write-Output 'Atraso de inicialização dos apps removido.'
"#.into(),
        ("startup-delay-off", true) => r#"
DelReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec'
Write-Output 'Atraso de inicialização padrão restaurado.'
"#.into(),

        ("show-extensions", false) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'HideFileExt' 0; Write-Output 'Extensões de arquivo visíveis.'"#.into(),
        ("show-extensions", true) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'HideFileExt' 1; Write-Output 'Extensões de arquivo ocultas.'"#.into(),

        ("show-hidden", false) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'Hidden' 1; Write-Output 'Arquivos ocultos visíveis.'"#.into(),
        ("show-hidden", true) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'Hidden' 2; Write-Output 'Arquivos ocultos escondidos.'"#.into(),

        ("dark-mode", false) => r#"
$p = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
SetReg $p 'AppsUseLightTheme' 0
SetReg $p 'SystemUsesLightTheme' 0
BroadcastSetting 'ImmersiveColorSet'
Write-Output 'Modo escuro global aplicado.'
"#.into(),
        ("dark-mode", true) => r#"
$p = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
SetReg $p 'AppsUseLightTheme' 1
SetReg $p 'SystemUsesLightTheme' 1
BroadcastSetting 'ImmersiveColorSet'
Write-Output 'Modo claro restaurado.'
"#.into(),

        ("taskbar-left", false) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarAl' 0; Write-Output 'Barra de tarefas à esquerda.'"#.into(),
        ("taskbar-left", true) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarAl' 1; Write-Output 'Barra de tarefas centralizada.'"#.into(),

        ("classic-context-menu", false) => r#"
$k = 'HKCU:\Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\InprocServer32'
if (-not (Test-Path -LiteralPath $k)) { New-Item -Path $k -Force | Out-Null }
Set-ItemProperty -LiteralPath $k -Name '(default)' -Value ''
Write-Output 'Menu de contexto clássico ativado (sem "Mostrar mais opções"; reinicie o Explorer/PC para aplicar).'
"#.into(),
        ("classic-context-menu", true) => r#"
Remove-Item -LiteralPath 'HKCU:\Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}' -Recurse -Force -ErrorAction SilentlyContinue
Write-Output 'Menu de contexto padrão do Windows 11 restaurado.'
"#.into(),

        ("clean-taskbar-win11", false) => r#"
$adv = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' 'SearchboxTaskbarMode' 1
SetReg $adv 'TaskbarDa' 0
SetReg $adv 'TaskbarMn' 0
SetReg $adv 'ShowTaskViewButton' 0
Write-Output 'Barra de tarefas limpa (Widgets, Chat e Visão de Tarefas ocultos; busca compacta).'
"#.into(),
        ("clean-taskbar-win11", true) => r#"
$adv = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' 'SearchboxTaskbarMode' 2
SetReg $adv 'TaskbarDa' 1
SetReg $adv 'TaskbarMn' 1
SetReg $adv 'ShowTaskViewButton' 1
Write-Output 'Elementos padrão da barra de tarefas restaurados.'
"#.into(),

        ("explorer-this-pc", false) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'LaunchTo' 1; Write-Output 'Explorador de Arquivos configurado para abrir em Este Computador.'"#.into(),
        ("explorer-this-pc", true) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'LaunchTo' 2; Write-Output 'Explorador restaurado para abrir em Início.'"#.into(),

        ("clipboard-history-on", false) => r#"SetReg 'HKCU:\Software\Microsoft\Clipboard' 'EnableClipboardHistory' 1; Write-Output 'Histórico da Área de Transferência (Win + V) ativado.'"#.into(),
        ("clipboard-history-on", true) => r#"SetReg 'HKCU:\Software\Microsoft\Clipboard' 'EnableClipboardHistory' 0; Write-Output 'Histórico da Área de Transferência desativado.'"#.into(),

        ("end-task-taskbar", false) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced\TaskbarDeveloperSettings' 'TaskbarEndTask' 1; Write-Output 'Botão "Finalizar tarefa" ativado no clique direito da Barra de Tarefas.'"#.into(),
        ("end-task-taskbar", true) => r#"SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced\TaskbarDeveloperSettings' 'TaskbarEndTask' 0; Write-Output 'Botão "Finalizar tarefa" removido da Barra de Tarefas.'"#.into(),

        ("numlock-on-boot", false) => r#"SetReg 'HKCU:\Control Panel\Keyboard' 'InitialKeyboardIndicators' '2' 'String'; Write-Output 'NumLock configurado para iniciar ligado.'"#.into(),
        ("numlock-on-boot", true) => r#"SetReg 'HKCU:\Control Panel\Keyboard' 'InitialKeyboardIndicators' '0' 'String'; Write-Output 'NumLock restaurado para padrão do sistema.'"#.into(),

        // ───────────── Privacidade ─────────────
        ("disable-lockscreen-tips", false) => r#"
$c = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'
SetReg $c 'SubscribedContent-338387Enabled' 0
SetReg $c 'RotatingLockScreenEnabled' 0
SetReg $c 'RotatingLockScreenOverlayEnabled' 0
Write-Output 'Dicas, notícias e curiosidades da Tela de Bloqueio desativadas.'
"#.into(),
        ("disable-lockscreen-tips", true) => r#"
$c = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'
SetReg $c 'SubscribedContent-338387Enabled' 1
SetReg $c 'RotatingLockScreenEnabled' 1
SetReg $c 'RotatingLockScreenOverlayEnabled' 1
Write-Output 'Dicas da Tela de Bloqueio restauradas.'
"#.into(),

        ("disable-copilot", false) => r#"
SetReg 'HKCU:\Software\Policies\Microsoft\Windows\WindowsCopilot' 'TurnOffWindowsCopilot' 1
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'ShowCopilotButton' 0
Write-Output 'Botão e painel do Copilot desativados.'
"#.into(),
        ("disable-copilot", true) => r#"
DelReg 'HKCU:\Software\Policies\Microsoft\Windows\WindowsCopilot' 'TurnOffWindowsCopilot'
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'ShowCopilotButton' 1
Write-Output 'Copilot restaurado ao padrão.'
"#.into(),
        ("disable-bing-search", false) => r#"SetReg 'HKCU:\Software\Policies\Microsoft\Windows\Explorer' 'DisableSearchBoxSuggestions' 1; Write-Output 'Busca Bing/Web do Menu Iniciar desativada.'"#.into(),
        ("disable-bing-search", true) => r#"DelReg 'HKCU:\Software\Policies\Microsoft\Windows\Explorer' 'DisableSearchBoxSuggestions'; Write-Output 'Sugestões de busca restauradas.'"#.into(),

        ("disable-ads", false) => r#"
$c = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'
foreach ($n in 'SubscribedContent-338387Enabled','SubscribedContent-338388Enabled','SubscribedContent-338389Enabled','SubscribedContent-353694Enabled','SubscribedContent-353696Enabled','SubscribedContent-310093Enabled','SystemPaneSuggestionsEnabled','SoftLandingEnabled','RotatingLockScreenOverlayEnabled','OemPreInstalledAppsEnabled','PreInstalledAppsEnabled','SilentInstalledAppsEnabled') { SetReg $c $n 0 }
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\AdvertisingInfo' 'Enabled' 0
$a = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
SetReg $a 'Start_IrisRecommendations' 0
SetReg $a 'ShowSyncProviderNotifications' 0
Write-Output 'Anúncios, sugestões e apps promocionais desativados.'
"#.into(),
        ("disable-ads", true) => r#"
$c = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager'
foreach ($n in 'SubscribedContent-338387Enabled','SubscribedContent-338388Enabled','SubscribedContent-338389Enabled','SubscribedContent-353694Enabled','SubscribedContent-353696Enabled','SubscribedContent-310093Enabled','SystemPaneSuggestionsEnabled','SoftLandingEnabled','RotatingLockScreenOverlayEnabled') { SetReg $c $n 1 }
SetReg 'HKCU:\Software\Microsoft\Windows\CurrentVersion\AdvertisingInfo' 'Enabled' 1
$a = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
SetReg $a 'Start_IrisRecommendations' 1
SetReg $a 'ShowSyncProviderNotifications' 1
Write-Output 'Sugestões e anúncios restaurados.'
"#.into(),

        ("disable-telemetry", false) => r#"
SetReg 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry' 0
foreach ($s in 'DiagTrack','dmwappushservice') {
  Set-Service -Name $s -StartupType Disabled -ErrorAction SilentlyContinue
  Stop-Service -Name $s -Force -ErrorAction SilentlyContinue
}
Write-Output 'Telemetria desativada e serviço DiagTrack parado.'
"#.into(),
        ("disable-telemetry", true) => r#"
DelReg 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry'
Set-Service -Name DiagTrack -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service -Name DiagTrack -ErrorAction SilentlyContinue
Set-Service -Name dmwappushservice -StartupType Manual -ErrorAction SilentlyContinue
Write-Output 'Telemetria restaurada ao padrão.'
"#.into(),

        // ───────────── Debloat ─────────────
        ("disable-hibernation", false) => "powercfg -h off; if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou' }; Write-Output 'Hibernação e Inicialização Rápida desativadas.'".into(),
        ("disable-hibernation", true) => "powercfg -h on; if ($LASTEXITCODE -ne 0) { throw 'powercfg falhou' }; Write-Output 'Hibernação reativada.'".into(),

        ("debloat-apps", false) => r#"
$bloat = 'Microsoft.BingNews','Microsoft.BingWeather','Microsoft.MicrosoftSolitaireCollection','Clipchamp.Clipchamp','Microsoft.WindowsFeedbackHub','Microsoft.YourPhone','Microsoft.549981C3F5F10','Microsoft.GetHelp','Microsoft.Getstarted','Microsoft.MicrosoftOfficeHub','Microsoft.WindowsMaps','Microsoft.People','Microsoft.ZuneVideo','Microsoft.MixedReality.Portal','MicrosoftTeams'
$n = 0
foreach ($b in $bloat) {
  $pk = Get-AppxPackage -Name $b -ErrorAction SilentlyContinue
  if ($pk) { $pk | Remove-AppxPackage -ErrorAction SilentlyContinue; $n++ }
}
Write-Output "$n apps pré-instalados removidos."
"#.into(),
        ("debloat-apps", true) => "Write-Output 'Apps removidos podem ser reinstalados pela Microsoft Store quando quiser.'".into(),

        // Compatibilidade com perfis antigos (o DNS agora fica na aba "Benchmark DNS").
        ("dns-cloudflare", false) => r#"
Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
  Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses ('1.1.1.1','1.0.0.1')
}
Write-Output 'DNS Cloudflare aplicado.'
"#.into(),
        ("dns-cloudflare", true) => r#"
Get-NetAdapter | Where-Object { $_.Status -eq 'Up' } | ForEach-Object {
  Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ResetServerAddresses
}
Write-Output 'DNS restaurado para automático.'
"#.into(),

        _ => return None,
    };
    Some(format!("{}\n{}", PS_HELPERS, body))
}

pub fn apply_windows_tweak(app: &AppHandle, tweak_id: &str, revert: bool) -> TaskResult {
    let source = format!("Otimização · {}", tweak_id);
    let Some(script) = script_for(tweak_id, revert) else {
        return TaskResult {
            ok: false,
            message: format!("Otimização '{}' não encontrada.", tweak_id),
            detail: None,
        };
    };

    match run_streaming_command(
        app,
        &source,
        "powershell",
        &["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script],
    ) {
        Ok(true) => {
            emit_log(app, "success", &source, if revert { "Ajuste revertido." } else { "Ajuste aplicado!" });
            TaskResult {
                ok: true,
                message: if revert { "Ajuste revertido!" } else { "Ajuste aplicado!" }.into(),
                detail: None,
            }
        }
        Ok(false) => {
            emit_log(app, "warn", &source, "O comando terminou com erro (ajustes marcados como ADMIN exigem o ForgePC como Administrador).");
            TaskResult {
                ok: false,
                message: "Não foi possível aplicar. Se o ajuste é marcado como ADMIN, reinicie o ForgePC como Administrador.".into(),
                detail: None,
            }
        }
        Err(e) => TaskResult { ok: false, message: e, detail: None },
    }
}

/// Lê no sistema se cada ajuste está realmente ligado (não depende do que o app "lembra").
/// `debloat-apps` não entra: remoção de apps não tem como ser conferida de forma confiável.
pub fn get_tweaks_state() -> HashMap<String, bool> {
    const SCRIPT: &str = r#"
$ErrorActionPreference = 'SilentlyContinue'
function V($p, $n) { (Get-ItemProperty -LiteralPath $p -Name $n -ErrorAction SilentlyContinue).$n }
function O($id, $c) { if ($c) { "$id=1" } else { "$id=0" } }
$adv = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'
$pers = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
$gcs = 'HKCU:\System\GameConfigStore'
$sp = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'
O 'show-extensions' ((V $adv 'HideFileExt') -eq 0)
O 'show-hidden' ((V $adv 'Hidden') -eq 1)
O 'taskbar-left' ((V $adv 'TaskbarAl') -eq 0)
O 'dark-mode' ((V $pers 'AppsUseLightTheme') -eq 0)
O 'disable-transparency' ((V $pers 'EnableTransparency') -eq 0)
O 'mouse-accel-off' ((V 'HKCU:\Control Panel\Mouse' 'MouseSpeed') -eq '0')
O 'ultimate-power' ((powercfg /getactivescheme | Out-String) -match 'Ultimate|Alto desempenho|High performance|Desempenho|8c5e7fda|e9a42b02')
O 'game-mode' ((V 'HKCU:\Software\Microsoft\GameBar' 'AutoGameModeEnabled') -eq 1)
O 'disable-game-dvr' (((V $gcs 'GameDVR_Enabled') -eq 0) -and ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled') -eq 0))
O 'fullscreen-opt-off' ((V $gcs 'GameDVR_FSEBehaviorMode') -eq 2)
O 'mmcss-games' ((V $sp 'SystemResponsiveness') -eq 0)
O 'foreground-priority' ((V 'HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl' 'Win32PrioritySeparation') -eq 38)
O 'power-throttling-off' ((V 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerThrottling' 'PowerThrottlingOff') -eq 1)
$q = powercfg /query SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 | Out-String
$m = [regex]::Matches($q, '0x[0-9a-fA-F]{8}')
O 'usb-suspend-off' (($m.Count -ge 2) -and ($m[$m.Count - 2].Value -eq '0x00000000'))
O 'disable-bg-apps' ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications' 'GlobalUserDisabled') -eq 1)
O 'network-no-nagle' (@(Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces' | Where-Object { (V $_.PSPath 'TCPNoDelay') -eq 1 }).Count -gt 0)
O 'delivery-opt-off' ((V 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization' 'DODownloadMode') -eq 0)
O 'disable-animations' ((V 'HKCU:\Control Panel\Desktop\WindowMetrics' 'MinAnimate') -eq '0')
O 'startup-delay-off' ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec') -eq 0)
O 'disable-bing-search' ((V 'HKCU:\Software\Policies\Microsoft\Windows\Explorer' 'DisableSearchBoxSuggestions') -eq 1)
O 'disable-ads' ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'SystemPaneSuggestionsEnabled') -eq 0)
O 'disable-telemetry' ((V 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry') -eq 0)
O 'disable-hibernation' (-not (Get-Item -LiteralPath "$env:SystemDrive\hiberfil.sys" -Force -ErrorAction SilentlyContinue))
O 'classic-context-menu' (Test-Path -LiteralPath 'HKCU:\Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\InprocServer32')
O 'clean-taskbar-win11' (((V $adv 'TaskbarDa') -eq 0) -and ((V $adv 'ShowTaskViewButton') -eq 0))
O 'explorer-this-pc' ((V $adv 'LaunchTo') -eq 1)
O 'clipboard-history-on' ((V 'HKCU:\Software\Microsoft\Clipboard' 'EnableClipboardHistory') -eq 1)
O 'end-task-taskbar' ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced\TaskbarDeveloperSettings' 'TaskbarEndTask') -eq 1)
O 'numlock-on-boot' ((V 'HKCU:\Control Panel\Keyboard' 'InitialKeyboardIndicators') -match '2|2147483650')
O 'disable-sticky-keys' ((V 'HKCU:\Control Panel\Accessibility\StickyKeys' 'Flags') -eq '506')
O 'audio-no-ducking' ((V 'HKCU:\Software\Microsoft\Multimedia\Audio' 'UserDuckingPreference') -eq 3)
O 'disable-lockscreen-tips' ((V 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'RotatingLockScreenOverlayEnabled') -eq 0)
O 'disable-copilot' (((V 'HKCU:\Software\Policies\Microsoft\Windows\WindowsCopilot' 'TurnOffWindowsCopilot') -eq 1) -or ((V $adv 'ShowCopilotButton') -eq 0))
"#;
    let mut out = HashMap::new();
    let Ok(output) = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    else {
        return out;
    };
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        if let Some((id, v)) = line.trim().split_once('=') {
            if v == "1" || v == "0" {
                out.insert(id.to_string(), v == "1");
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tweaks_state_and_monitors_smoke() {
        let state = get_tweaks_state();
        println!("TWEAKS_STATE ({} keys): {:?}", state.len(), state);
        for key in [
            "dark-mode",
            "classic-context-menu",
            "clean-taskbar-win11",
            "explorer-this-pc",
            "clipboard-history-on",
            "end-task-taskbar",
            "numlock-on-boot",
            "disable-sticky-keys",
            "audio-no-ducking",
            "disable-lockscreen-tips",
            "disable-copilot",
        ] {
            assert!(state.contains_key(key), "Missing tweak state key: {}", key);
            assert!(script_for(key, false).is_some(), "Missing apply script for {}", key);
            assert!(script_for(key, true).is_some(), "Missing revert script for {}", key);
        }

        let mons = crate::display_nvidia::list_monitors_refresh_rates();
        println!("MONITORS ({}): {:?}", mons.len(), mons);
        assert!(!mons.is_empty(), "Expected at least one active monitor");
        for m in &mons {
            assert!(m.width > 0 && m.height > 0);
            assert!(m.max_hz >= m.current_hz);
        }
    }
}
