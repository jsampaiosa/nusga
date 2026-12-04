@echo off
REM Clique duas vezes para rodar no Windows.
chcp 65001 > nul
cd /d "%~dp0"
python parabens.py %*
pause
