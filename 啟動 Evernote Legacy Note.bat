@echo off
title Evernote Legacy Note Server
cd /d "%~dp0"

set "PORT=3847"
set "URL=http://127.0.0.1:%PORT%"
set "META=%~dp0data\meta.json"

echo ============================================
echo   Evernote Legacy Note Local Server
echo   URL: %URL%
echo   Notes: %~dp0notes\
echo   Close this window to stop the server.
echo ============================================
echo.

powershell -NoProfile -Command "try { Invoke-WebRequest -Uri '%URL%/api/state' -TimeoutSec 1 -UseBasicParsing | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
    echo Server is already running. Opening app window...
    goto :OPEN_APP
)

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 900; $winArg = $null; if (Test-Path '%META%') { try { $m = Get-Content '%META%' -Raw | ConvertFrom-Json; if ($m.layout.windowWidth -and $m.layout.windowHeight) { $winArg = '--window-size=' + $m.layout.windowWidth + ',' + $m.layout.windowHeight } } catch {} }; $chrome = @('C:\Program Files\Google\Chrome\Application\chrome.exe','C:\Program Files (x86)\Google\Chrome\Application\chrome.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($chrome) { $a = @('--app=%URL%'); if ($winArg) { $a += $winArg }; Start-Process $chrome -ArgumentList $a } else { $edge = @('C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe','C:\Program Files\Microsoft\Edge\Application\msedge.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($edge) { $a = @('--app=%URL%','--disable-features=msEdgeMiniMenu,MiniMenu'); if ($winArg) { $a += $winArg }; Start-Process $edge -ArgumentList $a } else { Start-Process '%URL%' } }"

node server.js
goto :EOF

:OPEN_APP
powershell -NoProfile -WindowStyle Hidden -Command "$winArg = $null; if (Test-Path '%META%') { try { $m = Get-Content '%META%' -Raw | ConvertFrom-Json; if ($m.layout.windowWidth -and $m.layout.windowHeight) { $winArg = '--window-size=' + $m.layout.windowWidth + ',' + $m.layout.windowHeight } } catch {} }; $chrome = @('C:\Program Files\Google\Chrome\Application\chrome.exe','C:\Program Files (x86)\Google\Chrome\Application\chrome.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($chrome) { $a = @('--app=%URL%'); if ($winArg) { $a += $winArg }; Start-Process $chrome -ArgumentList $a } else { $edge = @('C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe','C:\Program Files\Microsoft\Edge\Application\msedge.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1; if ($edge) { $a = @('--app=%URL%','--disable-features=msEdgeMiniMenu,MiniMenu'); if ($winArg) { $a += $winArg }; Start-Process $edge -ArgumentList $a } else { Start-Process '%URL%' } }"
goto :EOF
