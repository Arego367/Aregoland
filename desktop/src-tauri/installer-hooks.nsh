; Aregoland — NSIS Installer-Hooks.
;
; Diese Datei wird von tauri.conf.json (bundle.windows.nsis.installerHooks)
; ganz oben in das erzeugte installer.nsi eingebunden, also NACH MUI2.nsh und
; FileFunc.nsh — LogicLib (${If}, ${FileExists}) steht damit zur Verfuegung.


; ── Alt-Installation "Aregoland Desktop" abloesen (Deckblatt 1003) ────────────
;
; PROBLEM. Der erzeugte NSIS-Installer haengt seine ganze Identitaet am
; productName, nicht am Bundle-Bezeichner:
;
;   Uninstall-Eintrag  HKCU\...\Uninstall\<productName>
;   Merker Install-Ort HKCU\Software\aregoland\<productName>
;   Standard-Ordner    %LOCALAPPDATA%\<productName>
;
; Mit der Umbenennung "Aregoland Desktop" -> "Aregoland" (Aras: die App heisst
; ueberall Aregoland, ohne Zusatz) findet der neue Installer die vorhandene
; Installation nicht mehr. Er wuerde daneben ein ZWEITES Aregoland anlegen:
; alter Ordner, alte Verknuepfung und alter Uninstall-Eintrag bleiben stehen.
; Beim stillen Selbst-Update waere das besonders bitter — der Nutzer startet
; weiter ueber die alte Verknuepfung die alte Fassung und bekommt denselben
; Update-Hinweis endlos erneut.
;
; LOESUNG. Vor dem Kopieren der neuen Dateien die Alt-Installation still
; deinstallieren und ihre Registry-Spuren entfernen. Der Bezeichner bleibt
; eu.aregoland.desktop, und die Nutzerdaten liegen unter
; %LOCALAPPDATA%\eu.aregoland.desktop bzw. %APPDATA%\eu.aregoland.desktop —
; die Umbenennung fasst sie nicht an. Der stille Deinstallierer laesst sie
; ebenfalls stehen: er raeumt Nutzerdaten nur, wenn im Dialog das Haekchen
; gesetzt wurde, und in /S gibt es keinen Dialog.
;
; NICHTS DARF HIER LAUT SCHEITERN. Jeder Zweig ist folgenlos, wenn er nicht
; greift: schlaegt die Ablösung fehl, entsteht schlimmstenfalls genau die
; Doppel-Installation, die es ohne diesen Hook ohnehin gaebe. Kein Abort, kein
; Dialog — sonst waere die Heilung schlimmer als die Krankheit.
;
; Wegwerf-Code: sobald keine Installation unter dem alten Namen mehr im Umlauf
; ist, kann dieser Hook ersatzlos raus.
!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1

  ; Install-Ort der Alt-Fassung. Leer = nie installiert -> nichts zu tun.
  ReadRegStr $0 SHCTX "Software\aregoland\Aregoland Desktop" ""
  ${If} $0 != ""
    ${If} $0 != "$INSTDIR"
    ${AndIf} ${FileExists} "$0\uninstall.exe"
      ; /S = still (killt die laufende App selbst, fragt nichts).
      ; _?= laesst den Deinstallierer an Ort und Stelle laufen, statt sich nach
      ;     %TEMP% zu kopieren — nur so wartet ExecWait wirklich auf sein Ende.
      ;     Er loescht sich dann aber nicht selbst; das machen wir unten.
      ;     Der Parameter muss unquotiert und zuletzt stehen, NSIS nimmt den
      ;     Rest der Zeile (Leerzeichen im Pfad sind damit in Ordnung).
      ClearErrors
      ExecWait '"$0\uninstall.exe" /S _?=$0' $1
      Delete "$0\uninstall.exe"
      ; Ohne /r: raeumt den Ordner nur, wenn wirklich nichts mehr drin liegt.
      RMDir "$0"
    ${EndIf}

    ; Registry-Spuren des alten Namens in jedem Fall entfernen — auch wenn der
    ; Ordner von Hand geloescht wurde und oben nichts zu deinstallieren war.
    ; Den Uninstall-Eintrag raeumt der Deinstallierer selbst; hier steht er
    ; fuer genau diesen Fall noch einmal.
    DeleteRegKey SHCTX "Software\aregoland\Aregoland Desktop"
    DeleteRegKey SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aregoland Desktop"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Aregoland Desktop"
  ${EndIf}

  Pop $1
  Pop $0
!macroend


; ── Icon-Cache anstossen (Aufgabe 493u) ──────────────────────────────────────
;
; Problem: Nach einem In-Place-Update (Selbst-Updater) oder einer Neuinstallation
; zeigt Windows im Startmenue/auf der Verknuepfung weiter das ALTE, im Shell-
; Icon-Cache gespeicherte App-Icon — obwohl die neue .exe bereits das neue Icon
; traegt (Fenster/Taskleiste zeigen es korrekt). Windows baut den Icon-Cache von
; sich aus erst bei Abmelden/Neustart neu auf.
;
; Fix: Nach der Installation den Shell-Icon-Cache anstossen. SHChangeNotify mit
; SHCNE_ASSOCCHANGED ist die Standard-Windows-API dafuer (kein Eigenbau) und
; laeuft sowohl bei der Neuinstallation als auch beim stillen Auto-Update —
; damit erscheint das neue Icon im Startmenue sofort.
!macro NSIS_HOOK_POSTINSTALL
  ; SHCNE_ASSOCCHANGED = 0x08000000, SHCNF_IDLIST = 0x0000
  ; void SHChangeNotify(LONG wEventId, UINT uFlags, LPCVOID dwItem1, LPCVOID dwItem2)
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
