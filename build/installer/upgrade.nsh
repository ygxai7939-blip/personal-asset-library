!ifndef BUILD_UNINSTALLER
!include LogicLib.nsh
!include FileFunc.nsh
!include nsDialogs.nsh

Var AssetLibraryPreviousDir
Var AssetLibraryPreviousVersion
Var AssetLibrarySetupDialog
Var AssetLibraryPathInput
Var AssetLibraryBrowseButton

!macro customPageAfterChangeDir
  Page custom AssetLibrarySetupPage AssetLibrarySetupLeave

  Function AssetLibraryFindPrevious
    StrCpy $AssetLibraryPreviousDir ""
    StrCpy $AssetLibraryPreviousVersion ""
    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 != ""
    ${AndIf} ${FileExists} "$0\${APP_EXECUTABLE_FILENAME}"
      GetFullPathName $AssetLibraryPreviousDir "$0"
      ReadRegStr $AssetLibraryPreviousVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" DisplayVersion
      StrCpy $INSTDIR $AssetLibraryPreviousDir
      Return
    ${EndIf}

    ; Recognize an earlier portable copy through this application's own shortcut.
    ; Do not search entire disks or delete arbitrary similarly named folders.
    ${IfNot} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
      Return
    ${EndIf}
    InitPluginsDir
    File /oname=$PLUGINSDIR\detect-portable.ps1 "${BUILD_RESOURCES_DIR}\installer\detect-portable.ps1"
    Delete "$PLUGINSDIR\portable-info.ini"
    nsExec::ExecToStack /TIMEOUT=15000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\detect-portable.ps1" -ShortcutPath "$DESKTOP\${SHORTCUT_NAME}.lnk" -ExecutableName "${APP_EXECUTABLE_FILENAME}" -ProductName "${PRODUCT_NAME}" -OutputPath "$PLUGINSDIR\portable-info.ini"'
    Pop $0
    Pop $1
    ${If} $0 == 0
      ReadINIStr $AssetLibraryPreviousDir "$PLUGINSDIR\portable-info.ini" Portable Path
      ReadINIStr $AssetLibraryPreviousVersion "$PLUGINSDIR\portable-info.ini" Portable Version
      ${If} $AssetLibraryPreviousDir != ""
        StrCpy $INSTDIR $AssetLibraryPreviousDir
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function AssetLibrarySetupPage
    Call AssetLibraryFindPrevious
    !insertmacro MUI_HEADER_TEXT "安装素材库 ${VERSION}" "识别旧版本并保留素材库和设置"
    nsDialogs::Create 1018
    Pop $AssetLibrarySetupDialog
    ${If} $AssetLibrarySetupDialog == error
      Abort
    ${EndIf}
    ${If} $AssetLibraryPreviousDir != ""
      ${NSD_CreateLabel} 0 0 100% 30u "检测到 $AssetLibraryPreviousVersion，将在原位置升级到 ${VERSION}。"
    ${Else}
      ${NSD_CreateLabel} 0 0 100% 30u "选择程序安装位置。使用过免安装版时，可选择原程序所在文件夹。"
    ${EndIf}
    Pop $0
    ${NSD_CreateLabel} 0 37u 100% 12u "安装位置"
    Pop $0
    ${NSD_CreateText} 0 53u 80% 14u "$INSTDIR"
    Pop $AssetLibraryPathInput
    ${NSD_CreateButton} 82% 52u 18% 16u "浏览…"
    Pop $AssetLibraryBrowseButton
    ${NSD_OnClick} $AssetLibraryBrowseButton AssetLibraryBrowse
    ${If} $AssetLibraryPreviousDir != ""
      SendMessage $AssetLibraryPathInput ${EM_SETREADONLY} 1 0
      EnableWindow $AssetLibraryBrowseButton 0
    ${EndIf}
    ${NSD_CreateLabel} 0 86u 100% 36u "安装和升级会保留图片、文件夹、标签与设置。程序位置与素材存储位置相互独立。"
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function AssetLibraryBrowse
    nsDialogs::SelectFolderDialog "选择程序安装位置" "$INSTDIR"
    Pop $0
    ${If} $0 == error
      Return
    ${EndIf}
    ${GetFileName} "$0" $1
    ${IfNot} ${FileExists} "$0\${APP_EXECUTABLE_FILENAME}"
    ${AndIf} $1 != "${APP_FILENAME}"
      StrCpy $0 "$0\${APP_FILENAME}"
    ${EndIf}
    StrCpy $INSTDIR $0
    ${NSD_SetText} $AssetLibraryPathInput "$INSTDIR"
  FunctionEnd

  Function AssetLibrarySetupLeave
    ${If} $AssetLibraryPreviousDir != ""
      StrCpy $INSTDIR $AssetLibraryPreviousDir
    ${Else}
      ${NSD_GetText} $AssetLibraryPathInput $0
      ${If} $0 == ""
        MessageBox MB_OK|MB_ICONEXCLAMATION "请选择程序安装位置。"
        Abort
      ${EndIf}
      GetFullPathName $INSTDIR "$0"
    ${EndIf}
  FunctionEnd
!macroend

!macro customInit
  ; This also fixes the target for silent upgrades before any files are written.
  Call AssetLibraryFindPrevious
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" InstallLocation "$INSTDIR"
!macroend
!endif
