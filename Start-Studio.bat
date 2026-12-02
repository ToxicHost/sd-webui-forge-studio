@echo off
setlocal
set "PYLAUNCHER_ALLOW_INSTALL="
set "PYLAUNCHER_ALWAYS_INSTALL="
set "PYTHON_MANAGER_AUTOMATIC_INSTALL=false"
title Forge Studio
:: A crash ends Python with a code like 0xC0000005, which %errorlevel% reads
:: as NEGATIVE: "if errorlevel 1" misses it and the window closes unread.
:: So every check below compares with 0.
cd /d "%~dp0"
:: Forge-Studio-Setup.exe keeps Studio's own Git here; updates use it.
if exist "%~dp0.installer\git\cmd\git.exe" set "PATH=%~dp0.installer\git\cmd;%PATH%"
:: Preserve the existing launch default. This option can change generated pixels.
set "STUDIO_ARGS=--fast-fp16"

if exist "venv\Scripts\python.exe" goto existing_environment
if defined PYTHON goto configured_python
:: An unsupported PATH Python can hand setup to an installed supported version.
python -c "" >nul 2>nul
if "%errorlevel%"=="0" goto path_python
py -3 -c "" >nul 2>nul
if "%errorlevel%"=="0" goto python_launcher
:: A Python in python.org's usual folders that neither PATH nor the py launcher
:: finds: just for this user (before Windows has refreshed PATH), or for all
:: users, installed without the launcher and without PATH.
for %%V in (313 312 311) do if exist "%LOCALAPPDATA%\Programs\Python\Python%%V\python.exe" (set "PYTHON=%LOCALAPPDATA%\Programs\Python\Python%%V\python.exe" & goto configured_python)
for %%V in (313 312 311) do if exist "%ProgramFiles%\Python%%V\python.exe" (set "PYTHON=%ProgramFiles%\Python%%V\python.exe" & goto configured_python)
echo Studio needs Python 3.11 to 3.13.
echo Install Python 3.13 with its launcher, or set PYTHON to a supported executable.
goto failed

:path_python
python "scripts\bootstrap_environment.py"
if not "%errorlevel%"=="0" goto failed
goto launch

:python_launcher
py -3 "scripts\bootstrap_environment.py"
if not "%errorlevel%"=="0" goto failed
goto launch

:configured_python
"%PYTHON%" "scripts\bootstrap_environment.py"
if not "%errorlevel%"=="0" goto failed
goto launch

:existing_environment
:: Also repairs an interrupted setup or newly required dependencies.
"venv\Scripts\python.exe" "scripts\bootstrap_environment.py" --quiet
if not "%errorlevel%"=="0" goto failed

:launch
if defined STUDIO_ASSET_DIR goto cached_assets
"venv\Scripts\python.exe" "scripts\setup_assets.py"
if not "%errorlevel%"=="0" goto failed
goto start

:cached_assets
"venv\Scripts\python.exe" "scripts\setup_assets.py" --from-directory "%STUDIO_ASSET_DIR%"
if not "%errorlevel%"=="0" goto failed

:start
"venv\Scripts\python.exe" start_studio.py %STUDIO_ARGS% %*
if not "%errorlevel%"=="0" goto failed
exit /b 0

:failed
echo.
pause
exit /b 1
