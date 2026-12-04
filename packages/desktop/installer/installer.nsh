!define PITCHCREW_INSTALLER_SOURCE "${__FILEDIR__}"

# electron-builder's default check matches arbitrary path prefixes and loads PowerShell profiles.
# Keep its running-app consent flow, using a bounded check of the actual shipped executables.
!macro pitchcrewProcessCommand MODE
  nsExec::ExecToStack /TIMEOUT=30000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\pitchcrew-processes.ps1" -InstallDirectory "$INSTDIR\." -PreviousUserDirectory "$R8" -PreviousMachineDirectory "$R9" -AppExecutable "${APP_EXECUTABLE_FILENAME}" -InstallerProcessId $R7 -Mode ${MODE}`
  Pop $R0
  Pop $R6
  ${If} $R0 != 0
  ${AndIf} $R0 != 10
    DetailPrint "Process check failed ($R0): $R6"
  ${EndIf}
!macroend

!macro customCheckAppRunning
  InitPluginsDir
  File /oname=$PLUGINSDIR\pitchcrew-processes.ps1 "${PITCHCREW_INSTALLER_SOURCE}\processes.ps1"
  Push $R7
  Push $R8
  Push $R9
  Push $R6
  Push $0
  System::Call 'kernel32::GetCurrentProcessId() i .r0'
  StrCpy $R7 $0
  Pop $0
  StrCpy $R8 ""
  StrCpy $R9 ""
  !ifndef BUILD_UNINSTALLER
    ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $R9 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $R8 != ""
      StrCpy $R8 "$R8\."
    ${EndIf}
    ${If} $R9 != ""
      StrCpy $R9 "$R9\."
    ${EndIf}
  !endif
  pitchcrew_check:
    !insertmacro pitchcrewProcessCommand check
    ${If} $R0 == 0
      Goto pitchcrew_done
    ${ElseIf} $R0 != 10
      Goto pitchcrew_check_failed
    ${EndIf}
    ${IfNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK pitchcrew_close
      SetErrorLevel 2
      Quit
    ${EndIf}
  pitchcrew_close:
    DetailPrint "$(appClosing)"
    !insertmacro pitchcrewProcessCommand close
    ${If} $R0 == 0
      Goto pitchcrew_done
    ${ElseIf} $R0 != 10
      Goto pitchcrew_check_failed
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY pitchcrew_check
    SetErrorLevel 2
    Quit
  pitchcrew_check_failed:
    MessageBox MB_RETRYCANCEL|MB_ICONSTOP "Pitchcrew Setup could not check running processes. Check that Windows PowerShell is available, then click Retry." /SD IDCANCEL IDRETRY pitchcrew_check
    SetErrorLevel 2
    Quit
  pitchcrew_done:
    !ifndef BUILD_UNINSTALLER
      ${if} ${isUpdated}
        !insertmacro pitchcrewMoveResources
      ${endif}
    !endif
    Pop $R6
    Pop $R9
    Pop $R8
    Pop $R7
!macroend

# The previous version's resources, a sibling of the installation folder. The old uninstaller
# moves everything inside the installation folder file by file, across volumes into %TEMP%.
!macro pitchcrewOldResources VAR
  Push $R5
  Push $R6
  # Name the sibling from the long path, so Pitchcrew finds it from its own executable path.
  System::Call 'kernel32::GetLongPathNameW(w "$INSTDIR", w .R5, i ${NSIS_MAX_STRLEN}) i .R6'
  ${if} $R6 = 0
    StrCpy $R5 "$INSTDIR"
  ${endif}
  StrCpy $R6 $R5 1 -1
  ${if} $R6 == "\"
    StrCpy $R5 $R5 -1
  ${endif}
  StrCpy $R6 "$R5.update-old"
  Exch $R6
  Exch
  Pop $R5
  Pop ${VAR}
!macroend

# The installer writes this into resources just before it moves them aside, so only its own backup
# is ever restored or removed; a folder someone else made there, such as a workspace, never is.
!define pitchcrewBackupMarker ".pitchcrew-update-backup"

# Sets $R6 to 1 when PATH is the installer's backup: a plain folder, never a reparse point, holding
# the marker. Callers keep $R6.
!macro pitchcrewOwnedBackup PATH
  System::Call 'kernel32::GetFileAttributesW(w "${PATH}") i .R6'
  ${if} $R6 <> -1
    IntOp $R6 $R6 & 0x410
  ${endif}
  ${if} $R6 = 16
  ${andIf} ${FileExists} "${PATH}\${pitchcrewBackupMarker}"
    StrCpy $R6 "1"
  ${else}
    StrCpy $R6 "0"
  ${endif}
!macroend

!ifndef BUILD_UNINSTALLER
  Var pitchcrewResourcesMoved

  # One same-volume rename, refused by Windows while any file inside is in use; then the old
  # uninstaller moves only Electron's root files. On error the update continues as before.
  !macro pitchcrewMoveResources
    StrCpy $pitchcrewResourcesMoved "0"
    !insertmacro pitchcrewOldResources $R9
    Push $R6
    # An earlier update stopped between its rename and the old uninstaller: put the app back first.
    # If that fails, the update goes on as the template's: the old app already lacks its files.
    !insertmacro pitchcrewOwnedBackup "$R9"
    ${if} $R6 == "1"
    ${andIfNot} ${FileExists} "$INSTDIR\resources\*.*"
      ClearErrors
      Rename "$R9" "$INSTDIR\resources"
      ${if} ${Errors}
        DetailPrint "Pitchcrew's previous files stay in $R9."
      ${else}
        Delete "$INSTDIR\resources\${pitchcrewBackupMarker}"
      ${endif}
      ClearErrors
    ${endif}
    ${ifNot} ${FileExists} "$R9\*.*"
    ${andIf} ${FileExists} "$INSTDIR\resources\*.*"
      ClearErrors
      FileOpen $R6 "$INSTDIR\resources\${pitchcrewBackupMarker}" w
      ${ifNot} ${Errors}
        FileClose $R6
        Rename "$INSTDIR\resources" "$R9"
      ${endif}
      ${if} ${Errors}
        ClearErrors
        Delete "$INSTDIR\resources\${pitchcrewBackupMarker}"
        ClearErrors
        DetailPrint "Pitchcrew resources are in use; removing them in place."
      ${else}
        StrCpy $pitchcrewResourcesMoved "1"
      ${endif}
    ${endif}
    Pop $R6
  !macroend

  # The old uninstaller failed after the rename: put the old app back so it still launches, or say
  # where its files are when Windows refuses.
  !macro pitchcrewRestoreResources
    ${if} $pitchcrewResourcesMoved == "1"
      !insertmacro pitchcrewOldResources $R9
      ClearErrors
      Rename "$R9" "$INSTDIR\resources"
      ${if} ${Errors}
        MessageBox MB_OK|MB_ICONEXCLAMATION "Pitchcrew's previous files are in $R9. Run this installer again to finish the update." /SD IDOK
      ${else}
        StrCpy $pitchcrewResourcesMoved "0"
        Delete "$INSTDIR\resources\${pitchcrewBackupMarker}"
      ${endif}
      ClearErrors
    ${endif}
  !macroend

  # The template's uninstaller result handling, restoring the moved resources before it quits or,
  # when the old uninstaller could not launch, before it installs over the old app in place.
  !macro pitchcrewUninstallResult
    ${if} ${Errors}
      !insertmacro pitchcrewRestoreResources
      DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
      Return
    ${endif}
    ${if} $R0 != 0
      !insertmacro pitchcrewRestoreResources
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0" /SD IDOK
      DetailPrint `Uninstall was not successful. Uninstaller error code: $R0.`
      SetErrorLevel 2
      Quit
    ${endif}
  !macroend

  !macro customUnInstallCheck
    !insertmacro pitchcrewUninstallResult
  !macroend

  !macro customUnInstallCheckCurrentUser
    !insertmacro pitchcrewUninstallResult
  !macroend

  # electron-updater starts every update silently; show the installer's progress instead.
  !macro customInit
    ${if} ${isUpdated}
      SetSilent normal
    ${endif}
  !macroend

  # An update keeps the existing scope instead of asking whom to install for.
  !macro customInstallMode
    ${if} ${isUpdated}
      ${if} $hasPerMachineInstallation == "1"
        StrCpy $isForceMachineInstall "1"
      ${else}
        StrCpy $isForceCurrentInstall "1"
      ${endif}
    ${endif}
  !macroend

  # Fresh installs keep the Finish page with "Run Pitchcrew"; an update starts the app and closes.
  !macro customFinishPage
    Function StartApp
      ${if} ${isUpdated}
        StrCpy $1 "--updated"
      ${else}
        StrCpy $1 ""
      ${endif}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    FunctionEnd

    Function pitchcrewFinishPre
      ${if} ${isUpdated}
        HideWindow
        Call StartApp
        Abort
      ${endif}
    FunctionEnd

    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
    !define MUI_PAGE_CUSTOMFUNCTION_PRE pitchcrewFinishPre
    !insertmacro MUI_PAGE_FINISH
  !macroend
!endif

!ifdef BUILD_UNINSTALLER
  # A real uninstall also removes the installer's backup a failed update left beside the
  # installation folder, never another folder there. A reparse point is never followed or removed.
  !macro customUnInstall
    ${ifNot} ${isUpdated}
      Push $R9
      Push $R6
      !insertmacro pitchcrewOldResources $R9
      !insertmacro pitchcrewOwnedBackup "$R9"
      ${if} $R6 == "1"
        RMDir /r "$R9"
      ${endif}
      Pop $R6
      Pop $R9
    ${endif}
  !macroend
!endif
