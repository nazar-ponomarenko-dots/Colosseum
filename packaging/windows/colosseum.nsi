; Colosseum Windows Setup Installer (NSIS Modern UI 2)
; Build: makensis -DVERSION=1.3.0 -DSTAGE_DIR=dist\colosseum-v1.3.0-windows-x64 -DOUT_FILE=dist\colosseum-v1.3.0-windows-x64-setup.exe packaging\windows\colosseum.nsi

Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef VERSION
  !define VERSION "1.3.0"
!endif
!ifndef STAGE_DIR
  !define STAGE_DIR "..\..\dist\colosseum-v1.3.0-windows-x64"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\..\dist\colosseum-v1.3.0-windows-x64-setup.exe"
!endif

!define APP_NAME "Colosseum"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Colosseum"

Name "${APP_NAME} ${VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Colosseum"
InstallDirRegKey HKCU "${UNINST_KEY}" "InstallLocation"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!define MUI_ICON "colosseum.ico"
!define MUI_UNICON "colosseum.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\bin\colo.exe"
!define MUI_FINISHPAGE_RUN_PARAMETERS "serve --open"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Colosseum Web UI"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "..\..\LICENSE"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"

Section "Colosseum Core (required)" SecCore
  SectionIn RO
  SetOutPath "$INSTDIR"
  File /r "${STAGE_DIR}\*.*"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Register Add/Remove Programs metadata
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${APP_NAME} ${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "Colosseum"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\bin\colo.exe,0"
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "URLInfoAbout" "https://github.com/pka-human/Colosseum"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINST_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Add colo to User PATH" SecPath
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$d = ''$INSTDIR\bin''; $$p = [Environment]::GetEnvironmentVariable(''Path'',''User''); $$a = @(); if ($$p) { $$a = $$p -split '';'' | Where-Object { $$_ -and $$_.Trim() -ne '''' } }; if (-not ($$a | Where-Object { $$_.TrimEnd(''\'') -ieq $$d.TrimEnd(''\'') })) { [Environment]::SetEnvironmentVariable(''Path'', (($$a + $$d) -join '';''), ''User'') }"'
SectionEnd

Section "Start Menu Shortcuts" SecStartMenu
  CreateDirectory "$SMPROGRAMS\Colosseum"
  CreateShortcut "$SMPROGRAMS\Colosseum\Colosseum.lnk" "$INSTDIR\bin\colo.exe" "" "$INSTDIR\bin\colo.exe" 0
  CreateShortcut "$SMPROGRAMS\Colosseum\Colosseum Web UI.lnk" "$INSTDIR\bin\colo.exe" "serve --open" "$INSTDIR\bin\colo.exe" 0
  CreateShortcut "$SMPROGRAMS\Colosseum\Uninstall Colosseum.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0
SectionEnd

Section /o "Desktop Shortcut (Web UI)" SecDesktop
  CreateShortcut "$DESKTOP\Colosseum Web UI.lnk" "$INSTDIR\bin\colo.exe" "serve --open" "$INSTDIR\bin\colo.exe" 0
SectionEnd

LangString DESC_SecCore ${LANG_ENGLISH} "Install Colosseum CLI, Terminal TUI, Local Web UI, Headless Backend Server, and runtime libraries."
LangString DESC_SecPath ${LANG_ENGLISH} "Add Colosseum bin directory to your user PATH so you can run 'colo' from any terminal."
LangString DESC_SecStartMenu ${LANG_ENGLISH} "Create Start Menu shortcuts for Colosseum Terminal and Colosseum Web UI."
LangString DESC_SecDesktop ${LANG_ENGLISH} "Create a Desktop shortcut to launch Colosseum Web UI."

LangString DESC_SecCore ${LANG_RUSSIAN} "Установить Colosseum CLI, терминальный TUI, локальный Web UI, headless-сервер и библиотеки."
LangString DESC_SecPath ${LANG_RUSSIAN} "Добавить Colosseum в пользовательский PATH для запуска 'colo' из любого терминала."
LangString DESC_SecStartMenu ${LANG_RUSSIAN} "Создать ярлыки в меню Пуск для Colosseum Terminal и Colosseum Web UI."
LangString DESC_SecDesktop ${LANG_RUSSIAN} "Создать ярлык на рабочем столе для запуска Colosseum Web UI."

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} $(DESC_SecCore)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecPath} $(DESC_SecPath)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartMenu} $(DESC_SecStartMenu)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} $(DESC_SecDesktop)
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$d = ''$INSTDIR\bin''; $$p = [Environment]::GetEnvironmentVariable(''Path'',''User''); if ($$p) { $$a = $$p -split '';'' | Where-Object { $$_ -and $$_.TrimEnd(''\'') -ine $$d.TrimEnd(''\'') }; [Environment]::SetEnvironmentVariable(''Path'', ($$a -join '';''), ''User'') }"'
  RMDir /r "$SMPROGRAMS\Colosseum"
  Delete "$DESKTOP\Colosseum Web UI.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
SectionEnd
