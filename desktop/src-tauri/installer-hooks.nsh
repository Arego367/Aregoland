; Aregoland Desktop — NSIS Installer-Hooks (Aufgabe 493u).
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
