param(
    [switch]$IncludeEmbeddedFivem
)

$ErrorActionPreference = 'Stop'
$root = 'c:\Users\ronal\Downloads\Ronaldo Port'
$exeSrc = Join-Path $root 'src-tauri\target\release\forgepc.exe'
$zipSrc = Join-Path $root 'src-tauri\assets\fivem\ks_graphic_v3.zip'
$exeDst = Join-Path $root 'ForgePC.exe'

$running = Get-Process -Name 'ForgePC' -ErrorAction SilentlyContinue
if ($running) {
    Write-Output 'FORGEPC_IS_RUNNING'
    exit 0
}

if (-not $IncludeEmbeddedFivem) {
    # Lightweight standalone ForgePC.exe (~5.5 MB) — FiveM pack is installed on demand as a plugin
    Copy-Item -LiteralPath $exeSrc -Destination $exeDst -Force
    $fi = Get-Item $exeDst
    $sha = (Get-FileHash -Path $exeDst -Algorithm SHA256).Hash
    Write-Output ("LIGHT_EXE_OK size={0:N2} MB mode=lightweight sha256={1}" -f ($fi.Length / 1MB), $sha)
    exit 0
}

$exeLen = [uint64](Get-Item $exeSrc).Length
$zipLen = [uint64](Get-Item $zipSrc).Length

# Optional monolithic PE executable: [forgepc.exe][ks_graphic_v3.zip][u64 start][u64 len]["FGPCZIP1"]
$outStream = [System.IO.File]::Open($exeDst, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
try {
    $s1 = [System.IO.File]::OpenRead($exeSrc)
    try { $s1.CopyTo($outStream) } finally { $s1.Dispose() }

    $s2 = [System.IO.File]::OpenRead($zipSrc)
    try { $s2.CopyTo($outStream) } finally { $s2.Dispose() }

    $bStart = [BitConverter]::GetBytes($exeLen)
    $bLen = [BitConverter]::GetBytes($zipLen)
    $bMagic = [System.Text.Encoding]::ASCII.GetBytes('FGPCZIP1')
    $outStream.Write($bStart, 0, 8)
    $outStream.Write($bLen, 0, 8)
    $outStream.Write($bMagic, 0, 8)
} finally {
    $outStream.Dispose()
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$fs = [System.IO.File]::OpenRead($exeDst)
try {
    $fs.Seek($fs.Length - 24, [System.IO.SeekOrigin]::Begin) | Out-Null
    $tr = New-Object byte[] 24
    $fs.Read($tr, 0, 24) | Out-Null
    $rStart = [BitConverter]::ToUInt64($tr, 0)
    $rLen = [BitConverter]::ToUInt64($tr, 8)
    $rMagic = [System.Text.Encoding]::ASCII.GetString($tr, 16, 8)
    if ($rMagic -ne 'FGPCZIP1' -or ($rStart + $rLen + 24) -ne [uint64]$fs.Length) {
        throw "Trailer mismatch! magic=$rMagic start=$rStart len=$rLen total=$($fs.Length)"
    }
} finally {
    $fs.Dispose()
}

$z = [System.IO.Compression.ZipFile]::OpenRead($zipSrc)
$entryCount = $z.Entries.Count
$z.Dispose()

$fi = Get-Item $exeDst
$sha = (Get-FileHash -Path $exeDst -Algorithm SHA256).Hash
Write-Output ("PACKED_EXE_OK size={0:N2} MB entries={1} magic=FGPCZIP1 sha256={2}" -f ($fi.Length / 1MB), $entryCount, $sha)
