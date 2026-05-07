# Bundled Assets

`initial-bundle.tar.gz` (optional, wird zur Build-Zeit erzeugt) ist das im APK
mitgelieferte Web-Bundle, das der OTA-Konsument bei Erst-Installation oder
nach Cache-Wipe als Fallback nutzt.

Format: identisch zu `/bundles/<hash>.tar.gz` aus dem Server-Manifest
(siehe `restart-frontend.sh` → `dist/bundles/bundle-<sha256>.tar.gz`).

Der Gradle-Task `copyInitialBundle` (in `app/build.gradle` definiert) kopiert
das jüngste Bundle aus `../dist/bundles/` vor dem `mergeAssets`-Schritt
hierher, sofern vorhanden. Fehlt das Bundle, läuft die App trotzdem — sie
fällt dann beim ersten Start auf direktes Laden vom Endpoint zurück
(`app.aregoland.eu` bzw. `dev.aregoland.eu`).

Das Bundle wird **nicht** ins Repo eingecheckt — `.gitignore` schließt es aus.
