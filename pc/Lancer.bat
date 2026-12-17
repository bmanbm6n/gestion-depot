@echo off
cd /d "%~dp0"
set "YB_SRC=%~dp0.."
if exist "%YB_SRC%\index.html" (
  if not exist app mkdir app
  for %%f in (index.html manifest.json icon-192.png icon-512.png accueil.jpg) do copy /Y "%YB_SRC%\%%f" app\ >nul
)
python -c "import webview" 2>nul || python -m pip install pywebview
start "" pythonw YoBeidy.py
