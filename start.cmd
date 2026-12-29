@echo off
chcp 65001 >nul
rem 本地打开就业市场雷达看板（读取 data/latest.js 快照）
start "" "%~dp0index.html"
