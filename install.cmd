@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
set "source=%~dp0pirten-no-images.middleware.mjs"
if not exist "%source%" (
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
set "dest=%dir%\pirten-no-images.middleware.mjs"
if not exist "%dir%\" mkdir "%dir%"
if not exist "%dir%\" goto failed
if /i not "%source%"=="%dest%" copy /b /y "%source%" "%dest%" >nul
if errorlevel 1 goto failed
"%MAGPIE_BIN%" plugin add "%dest%"
if errorlevel 1 goto failed
echo 安装完成。请确认上方显示 onRequest 和 onProvider。
if /i not "%~1"=="--no-pause" pause
exit /b 0

:failed
echo 安装未完成，请查看上面的提示。
if /i not "%~1"=="--no-pause" pause
exit /b 1
