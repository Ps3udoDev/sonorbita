# Prepara los MP3 sintéticos de fase 0.5 a partir de fixtures/calibracion.wav.
# FFmpeg y libmp3lame solo preparan datos de prueba; la app nunca los invoca.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

$origen = 'fixtures/calibracion.wav'
$destino = 'fixtures/fase-0-5'
if (-not (Test-Path -LiteralPath $origen -PathType Leaf)) {
    throw "Falta $origen. Ejecuta: cargo run --locked --manifest-path src-tauri/Cargo.toml --example calibracion"
}
if ((Test-Path -LiteralPath $destino) -and (Get-ChildItem -LiteralPath $destino -Force | Select-Object -First 1)) {
    throw "$destino no está vacío. Bórralo para regenerar; no se sobrescriben archivos."
}
New-Item -ItemType Directory -Force -Path $destino | Out-Null

function Invoke-Ffmpeg([string[]] $argumentos) {
    & ffmpeg -v error -n @argumentos
    if ($LASTEXITCODE -ne 0) { throw "ffmpeg terminó con código $LASTEXITCODE" }
}

foreach ($rate in 44100, 48000) {
    foreach ($mode in 'cbr', 'vbr') {
        foreach ($tag in 'xing', 'raw') {
            $mp3 = "$destino/patron-$rate-$mode-$tag.mp3"
            $calidad = if ($mode -eq 'cbr') { '-b:a', '192k' } else { '-q:a', '2' }
            $xing = if ($tag -eq 'xing') { '1' } else { '0' }
            Invoke-Ffmpeg (@('-i', $origen, '-map_metadata', '-1', '-ar', "$rate", '-ac', '2', '-c:a', 'libmp3lame') + $calidad + @('-write_xing', $xing, $mp3))
            if ($tag -eq 'xing') {
                Invoke-Ffmpeg @('-i', $mp3, '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', "$destino/patron-$rate-$mode-$tag.wav")
            }
        }
    }
}
# Caso corto: 0,5 s de silencio inicial conocido y 2 s del tramo 220 Hz (L) / 880 Hz (R).
$corto = "$destino/corto-44100-cbr-xing"
Invoke-Ffmpeg @('-ss', '10', '-t', '2', '-i', $origen, '-af', 'adelay=500:all=1', '-map_metadata', '-1', '-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '192k', '-write_xing', '1', "$corto.mp3")
Invoke-Ffmpeg @('-i', "$corto.mp3", '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', "$corto.wav")
Invoke-Ffmpeg @('-i', $origen, '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', "$destino/patron-44100.wav")
Get-ChildItem -LiteralPath $destino | Format-Table Name, Length
