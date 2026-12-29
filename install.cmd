@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
set "files=package.json pirten-good.middleware.mjs pirten-good.hooks.mjs turns.mjs settings\index.html settings\settings.css settings\settings.js"
for %%F in (%files%) do if not exist "%~dp0%%F" (
  echo 请先完整解压 ZIP，再运行 install.cmd。
  goto failed
)

if not defined MAGPIE_BIN if exist "%LOCALAPPDATA%\Programs\magpie\magpie.com" set "MAGPIE_BIN=%LOCALAPPDATA%\Programs\magpie\magpie.com"
if not defined MAGPIE_BIN if exist "%ProgramFiles%\magpie\magpie.com" set "MAGPIE_BIN=%ProgramFiles%\magpie\magpie.com"
if not defined MAGPIE_BIN for %%P in (magpie.com magpie.exe) do if not defined MAGPIE_BIN set "MAGPIE_BIN=%%~$PATH:P"
if not defined MAGPIE_BIN (
  echo 找不到 Magpie。请先安装，或用 MAGPIE_BIN 指定 magpie.com 的完整路径。
  goto failed
)

set "config="
for /f "tokens=1,*" %%A in ('"%MAGPIE_BIN%" data') do if "%%A"=="files:" set "config=%%B"
if not defined config (
  echo 无法获取 Magpie 数据目录。请在终端检查 magpie data。
  goto failed
)
set "dir=%config%\local-plugins"
set "dest=%dir%\pirten-good"
if not exist "%dest%\" mkdir "%dest%"
if not exist "%dest%\" goto failed
if not exist "%dest%\settings\" mkdir "%dest%\settings"
if not exist "%dest%\settings\" goto failed
if /i not "%~dp0"=="%dest%\" for %%F in (%files%) do (
  copy /b /y "%~dp0%%F" "%dest%\%%F" >nul
  if errorlevel 1 goto failed
)
"%MAGPIE_BIN%" plugin add "%dest%"
if errorlevel 1 goto failed
set "legacy=%dir%\pirten-no-images.middleware.mjs"
if exist "%legacy%" (
  "%MAGPIE_BIN%" plugin list | findstr /i /l /c:"pirten-no-images.middleware.mjs" >nul
  if not errorlevel 1 (
    "%MAGPIE_BIN%" plugin off "%legacy%"
    if errorlevel 1 goto failed
  )
)
echo pirten good 安装完成。请确认请求钩子和中间件 onRequest、onProvider 均已加载。
if /i not "%~1"=="--no-pause" pause
exit /b 0

:failed
echo 安装未完成，请查看上面的提示。
if /i not "%~1"=="--no-pause" pause
exit /b 1
