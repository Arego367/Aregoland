# Keystore

Hier liegt der Release-Keystore (`aregoland.jks`).

**Niemals committen** — `.gitignore` schliesst `*.jks` und `*.keystore` aus.
Verlust = neue `applicationId` noetig oder Play-App-Signing-Recovery.

## Neu erzeugen

```
keytool -genkeypair -v \
    -keystore aregoland.jks \
    -alias aregoland \
    -keyalg RSA -keysize 4096 -validity 10000 \
    -dname 'CN=Aregoland, O=Aregoland, C=DE'
```

Passwort getrennt verwahren (Passwort-Manager).

## Backup

Mindestens **zwei** Offline-Kopien an unabhaengigen Orten — nach Verlust ist
die App-Identitaet auf Play unwiderruflich verloren (es sei denn Play App
Signing greift, siehe Play Console).
