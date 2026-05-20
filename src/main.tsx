
  import { createRoot } from "react-dom/client";
  import App from "./app/App.tsx";
  import "./styles/index.css";
  import "./i18n/i18n";
  import { installBundleIntegrityHeader } from "./app/lib/bundle-integrity";

  // 1261d: Vor dem ersten fetch — wickelt window.fetch ein, sodass jedes
  // Same-Origin-Request den lokalen Bundle-Commit mitschickt. Der Signaling-
  // Server vergleicht gegen seine known-commits-Liste und loggt Unbekannte.
  installBundleIntegrityHeader();

  createRoot(document.getElementById("root")!).render(<App />);

  // Service-Worker nur auf App-Domains registrieren.
  // Hauptseiten (aregoland.eu/.de/.com) cachen sich keine App-Shell ein.
  if ("serviceWorker" in navigator) {
    const host = self.location.hostname;
    const isAppDomain =
      host.startsWith("app.") ||
      host.startsWith("dev.") ||
      host === "localhost" ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host);
    if (isAppDomain) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("/sw.js", { scope: "/" });
      });
    }
  }
