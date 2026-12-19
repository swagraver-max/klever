@echo off
setlocal
cd /d "%~dp0"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
set "VCVARS="
if exist "%VSWHERE%" (
  for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -find VC\Auxiliary\Build\vcvars64.bat`) do set "VCVARS=%%i"
)
if not defined VCVARS (
  echo vcvars64.bat not found. Install Visual Studio Build Tools with C++ workload.
  exit /b 1
)
call "%VCVARS%" >nul
if not exist "icon.ico" (
  echo icon.ico not found next to build.bat
  exit /b 1
)
rc /nologo /fo "src\setup.res" "src\setup.rc"
if errorlevel 1 exit /b 1
cl /nologo /utf-8 /O2 /EHsc /std:c++17 /DUNICODE /D_UNICODE /Fo:"src\\" /Fe:"Setup.exe" "src\Setup.cpp" "src\setup.res" ^
  /link /SUBSYSTEM:WINDOWS /ENTRY:wWinMainCRTStartup user32.lib gdi32.lib gdiplus.lib shell32.lib ole32.lib uuid.lib shlwapi.lib winhttp.lib advapi32.lib
if errorlevel 1 exit /b 1
del /q "src\*.obj" 2>nul
echo Done: %~dp0Setup.exe