@echo off
chcp 65001 >nul
setlocal
set CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe
if not exist "%CSC%" (
  echo Не найден компилятор C# .NET Framework 4.x: %CSC%
  exit /b 1
)
if not exist "%~dp0icon.ico" copy /Y "%~dp0..\icon.ico" "%~dp0icon.ico" >nul
"%CSC%" /nologo /target:winexe /platform:x64 /out:"%~dp0Setup.exe" /win32icon:"%~dp0icon.ico" ^
  /reference:System.Windows.Forms.dll /reference:System.Drawing.dll ^
  /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll ^
  /reference:System.Net.Http.dll "%~dp0src\Setup.cs"
if errorlevel 1 exit /b 1
echo Готово: %~dp0Setup.exe
