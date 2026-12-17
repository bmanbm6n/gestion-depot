@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === Creation de Yo Beidy (YoBeidy.exe) ===
where python >nul 2>nul
if errorlevel 1 (
  echo Python n'est pas installe.
  echo Installez Python 3.12 depuis https://www.python.org/downloads/ en cochant "Add Python to PATH".
  pause
  exit /b 1
)
echo Telechargement des outils (environ 15 Mo, une seule fois)...
python -m pip install --upgrade pywebview pyinstaller
if errorlevel 1 (
  echo ERREUR pendant le telechargement. Verifiez la connexion internet et relancez.
  pause
  exit /b 1
)
rem Fichiers de l'application : recopies depuis le dossier du depot GitHub (index.html...)
set "YB_SRC=%~dp0.."
if exist "%YB_SRC%\index.html" (
  if not exist app mkdir app
  for %%f in (index.html manifest.json icon-192.png icon-512.png accueil.jpg) do copy /Y "%YB_SRC%\%%f" app\ >nul
)
if exist build rmdir /s /q build
if exist dist rmdir /s /q dist
python -m PyInstaller --noconfirm --onedir --windowed --name YoBeidy --icon icone.ico --add-data "app;app" YoBeidy.py
if not exist dist\YoBeidy\YoBeidy.exe (
  echo ERREUR : la creation a echoue, lisez les messages ci-dessus.
  pause
  exit /b 1
)
xcopy /E /I /Y app dist\YoBeidy\app >nul
echo.
echo TERMINE !
echo Le programme est le dossier :  dist\YoBeidy
echo   (YoBeidy.exe + _internal + app : ne jamais les separer)
echo Copiez TOUT le dossier dist\YoBeidy sur le PC du depot, par exemple dans C:\YoBeidy
pause
