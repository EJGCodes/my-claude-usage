!include "WordFunc.nsh"

; When this setup was built, so a newer build with the same version number counts as an update, not a reinstall
!define /utcdate BUILD_STAMP "%Y%m%d%H%M%S"

; Uninstalling puts Claude Code's and Claude Desktop's settings back; an update leaves them alone
!macro customUnInstall
    ${ifNot} ${isUpdated}
        ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --remove-integrations'
    ${endIf}
!macroend

; electron-builder declares this only for its own check, which customCheckAppRunning replaces
Var pid

; Updating, reinstalling, or removing closes the running app on its own instead of asking first: the person already
; chose to change it. Only if Windows won't let it close (such as when it runs as administrator) does a message ask
; them to close it. Replaces electron-builder's own check, which asks with an OK and Cancel prompt
!macro customCheckAppRunning
    ; Setup's own process, which electron-builder's close step skips
    System::Call 'kernel32::GetCurrentProcessId() i .r0'
    StrCpy $pid $0
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0

    ${if} $R0 == 0
        DetailPrint "$(appClosing)"
        !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 0
        Sleep 300
        StrCpy $R1 0

        ${do}
            IntOp $R1 $R1 + 1
            !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0

            ${if} $R0 != 0
                ${break}
            ${endIf}

            ; Still running: give it a moment, then force it
            Sleep 1000
            !insertmacro KILL_PROCESS "${APP_EXECUTABLE_FILENAME}" 1

            ${if} $R1 > 3
                MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +2
                Quit
                StrCpy $R1 0
            ${endIf}
        ${loop}
    ${endIf}
!macroend

; Asks what to do when the app is already installed; inserted once NSIS's helpers are loaded
!macro customHeader
!ifndef BUILD_UNINSTALLER
    !define CHOICE_INSTALL 101
    !define CHOICE_UNINSTALL 102

    Var foundDir
    Var foundVersion
    Var choice
    Var foundBuild
    Var askTitle
    Var askText
    Var choiceLabel
    Var choiceNote

    ; What the message says once installing over an existing copy is done; empty for a first install
    Var doneTitle
    Var doneText

    ; Windows' own dialog with labeled buttons. $choice is the button's number, 2 for Cancel, or "error"
    Function askWhatToDo
        Push $0
        Push $1
        Push $2
        Push $3
        Push $4
        Push $5
        Push $6
        Push $7

        System::Call '*(&w64 "My Claude Usage Setup") p .r0'
        System::Call '*(&w128 "$askTitle") p .r1'
        System::Call '*(&w256 "$askText") p .r2'
        System::Call '*(&w256 "$choiceLabel$\n$choiceNote Your settings and usage history stay.") p .r3'
        System::Call '*(&w256 "Uninstall$\nRemoves the app and its changes to Claude. Your usage history stays.") p .r4'
        System::Call '*(i ${CHOICE_INSTALL}, p r3, i ${CHOICE_UNINSTALL}, p r4) p .r5'
        System::Call 'kernel32::GetModuleHandleW(p 0) p .r6'

        ; TASKDIALOGCONFIG: 0x18 is command links plus closing with Esc; common button 8 is Cancel; icon 103 is the app's
        System::Call '*(i 96, p 0, p r6, i 0x18, i 8, p r0, p 103, p r1, p r2, i 2, p r5, i ${CHOICE_INSTALL}, \
            i 0, p 0, i 0, p 0, p 0, p 0, p 0, p 0, p 0, p 0, p 0, i 0) p .r7'
        StrCpy $choice "error"
        System::Call 'comctl32::TaskDialogIndirect(p r7, *i .s, p 0, p 0) i .r6'
        Pop $choice

        ${if} $6 != 0
            StrCpy $choice "error"
        ${endIf}

        System::Free $7
        System::Free $5
        System::Free $4
        System::Free $3
        System::Free $2
        System::Free $1
        System::Free $0
        Pop $7
        Pop $6
        Pop $5
        Pop $4
        Pop $3
        Pop $2
        Pop $1
        Pop $0
    FunctionEnd

    Function showDone
        Push $0
        Push $1
        StrCpy $doneText "$doneText$\n$\nIf Claude Desktop is open, restart it so its chat reconnects to My Claude Usage.$\n$\nSelect OK to open it. It always runs in the tray."
        System::Call 'kernel32::GetModuleHandleW(p 0) p .r0'
        System::Call 'comctl32::TaskDialog(p 0, p r0, w "My Claude Usage Setup", w "$doneTitle", w "$doneText", \
            i 1, p 103, p 0) i .r1'

        ${if} $1 != 0
            MessageBox MB_OK|MB_ICONINFORMATION|MB_SETFOREGROUND "$doneTitle$\r$\n$\r$\n$doneText"
        ${endIf}

        Pop $1
        Pop $0
    FunctionEnd

    ; Runs the installed copy's uninstaller from a temporary folder, so it can delete its own, and waits for it
    Function uninstallFoundCopy
        InitPluginsDir
        CopyFiles /SILENT "$foundDir\${UNINSTALL_FILENAME}" "$PLUGINSDIR\found-uninstaller.exe"
        ClearErrors
        ExecWait '"$PLUGINSDIR\found-uninstaller.exe" /S /currentuser _?=$foundDir' $choice

        ${if} ${Errors}
        ${orIf} $choice != 0
            MessageBox MB_OK|MB_ICONEXCLAMATION "My Claude Usage couldn't be uninstalled. Close the app from its tray icon, then run this setup again."
        ${else}
            MessageBox MB_OK|MB_ICONINFORMATION "My Claude Usage is uninstalled. Your usage history stays on this computer in case you install it again."
        ${endIf}
    FunctionEnd

    Function checkFoundCopy
        ReadRegStr $foundDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
        ReadRegStr $foundVersion HKCU "${UNINSTALL_REGISTRY_KEY}" DisplayVersion

        ${if} $foundDir != ""
        ${andIf} $foundVersion != ""
        ${andIf} ${FileExists} "$foundDir\${APP_EXECUTABLE_FILENAME}"
        ${andIf} ${FileExists} "$foundDir\${UNINSTALL_FILENAME}"
            ReadRegStr $foundBuild HKCU "${INSTALL_REGISTRY_KEY}" BuildStamp
            ${VersionCompare} "${VERSION}" "$foundVersion" $choice

            ${if} $choice == 1
                StrCpy $askTitle "Update My Claude Usage"
                StrCpy $askText "You have version $foundVersion. This setup has version ${VERSION}, which is newer."
                StrCpy $choiceLabel "Update to version ${VERSION}"
                StrCpy $choiceNote "Installs the new version."
                StrCpy $doneTitle "Update complete!"
                StrCpy $doneText "My Claude Usage went from version $foundVersion to ${VERSION}."
            ${elseIf} $choice == 2
                StrCpy $askTitle "You have a newer version"
                StrCpy $askText "You have version $foundVersion. This setup has version ${VERSION}, which is older."
                StrCpy $choiceLabel "Go back to version ${VERSION}"
                StrCpy $choiceNote "Replaces your newer version."
                StrCpy $doneTitle "Older version installed"
                StrCpy $doneText "My Claude Usage went back from version $foundVersion to ${VERSION}."
            ${elseIf} "$foundBuild" == "${BUILD_STAMP}"
                StrCpy $askTitle "My Claude Usage is already installed"
                StrCpy $askText "You have version ${VERSION}, the same one as in this setup."
                StrCpy $choiceLabel "Reinstall version ${VERSION}"
                StrCpy $choiceNote "Installs the same version again, to fix a problem."
                StrCpy $doneTitle "Reinstall complete!"
                StrCpy $doneText "The same version, ${VERSION}, was installed again."
            ${elseIf} "$foundBuild" S> "${BUILD_STAMP}"
                StrCpy $askTitle "You have a newer build"
                StrCpy $askText "Your copy of version ${VERSION} was built after the one in this setup."
                StrCpy $choiceLabel "Go back to this older build"
                StrCpy $choiceNote "Replaces your newer build."
                StrCpy $doneTitle "Older build installed"
                StrCpy $doneText "My Claude Usage went back to an older build of version ${VERSION}."
            ${else}
                StrCpy $askTitle "Update My Claude Usage"
                StrCpy $askText "This setup has a newer build of version ${VERSION} than the one you have."
                StrCpy $choiceLabel "Update to the newer build"
                StrCpy $choiceNote "Installs the latest changes."
                StrCpy $doneTitle "Update complete!"
                StrCpy $doneText "You now have the newer build of version ${VERSION}."
            ${endIf}

            Call askWhatToDo

            ${if} $choice == "error"
                MessageBox MB_OKCANCEL|MB_ICONQUESTION "$askText$\r$\n$\r$\nSelect OK to continue: $choiceLabel. Your settings and usage history stay." IDOK +2
                Quit
            ${elseIf} $choice == ${CHOICE_UNINSTALL}
                Call uninstallFoundCopy
                Quit
            ${elseIf} $choice != ${CHOICE_INSTALL}
                Quit
            ${endIf}
        ${endIf}
    FunctionEnd
!endif
!macroend

; Silent installs skip the question
!macro customInit
    ${ifNot} ${Silent}
        Call checkFoundCopy
    ${endIf}
!macroend

; Runs once everything is in place, before the app opens again; a first install opens setup instead of a message
!macro customInstall
    WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" BuildStamp "${BUILD_STAMP}"

    ${ifNot} ${Silent}
    ${andIf} $doneText != ""
        ; "Installing, please wait" would still show behind the message
        HideWindow
        Call showDone
    ${endIf}
!macroend
