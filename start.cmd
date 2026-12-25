@echo off
cd /d "%~dp0"
if exist ".\dist\0.4.0\ReArena\ReArena.exe" (
 start "" ".\dist\0.4.0\ReArena\ReArena.exe" %*
) else if exist ".\native\target\release\rearena.exe" (
 start "" ".\native\target\release\rearena.exe" %*
) else (
 echo ReArena 0.4.0 is missing. Run build-native.ps1 first.
 exit /b 1
)
