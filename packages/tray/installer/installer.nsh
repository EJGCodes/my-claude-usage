!include "WordFunc.nsh"

; Uninstalling puts Claude Code's and Claude Desktop's settings back; an update leaves them alone
!macro customUnInstall
    ${ifNot} ${isUpdated}
        ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --remove-integrations'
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
    Var choiceLabel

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
        System::Call '*(&w128 "My Claude Usage is already installed") p .r1'
        System::Call '*(&w128 "Version $foundVersion is on this computer.") p .r2'
        System::Call '*(&w256 "$choiceLabel$\nYour settings and usage history stay.") p .r3'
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
            ${VersionCompare} "${VERSION}" "$foundVersion" $choice

            ${if} $choice == 1
                StrCpy $choiceLabel "Update to version ${VERSION}"
            ${elseIf} $choice == 2
                StrCpy $choiceLabel "Go back to version ${VERSION}"
            ${else}
                StrCpy $choiceLabel "Reinstall version ${VERSION}"
            ${endIf}

            Call askWhatToDo

            ${if} $choice == "error"
                MessageBox MB_OKCANCEL|MB_ICONQUESTION "My Claude Usage $foundVersion is already installed. Select OK to install version ${VERSION} over it. Your settings and usage history stay." IDOK +2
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
