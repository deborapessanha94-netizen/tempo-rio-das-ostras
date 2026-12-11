@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo   ATUALIZADOR DA CARTA SINOTICA CHM -> TEMPO EM RIO DAS OSTRAS
echo ============================================================
echo Procura automaticamente a C26*.png mais recente em:
echo   - C:\Users\debor\Downloads\previsao\
echo   - C:\Users\debor\Downloads\
echo.
python scripts\sync_local_carta.py
echo.
pause
