@echo off
setlocal
if not defined YFFM_TORCH_PYTHON set "YFFM_TORCH_PYTHON=D:\Comfy-Desktop\ComfyUI-Installs\Yang_Pic_Server\ComfyUI\.venv\Scripts\python.exe"
if exist "%YFFM_TORCH_PYTHON%" goto train
echo GPU Python not found. Set YFFM_TORCH_PYTHON to the full path to a CUDA PyTorch python.exe.
if "%~1"=="" pause
exit /b 1
:train
"%YFFM_TORCH_PYTHON%" -E -s -X utf8 -u "%~dp0train_local.py" %*
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
