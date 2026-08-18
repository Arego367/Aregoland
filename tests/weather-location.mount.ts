/**
 * Test-Helfer zu `weather-location.spec.ts` (Deckblatt 1185, Support #108).
 *
 * Mountet den Wetter-Bildschirm mit einem BEREITS vorhandenen Standort — genau
 * die Lage aus dem Ticket-Mitschnitt (Forecast/Luft/Marine antworten mit 200,
 * es ist also mindestens ein Ort gespeichert). Im Leer-Zustand stehen die drei
 * grossen Knoepfe da; sobald ein Ort existiert, fuehrt der Weg zum Wechseln
 * ausschliesslich ueber das Kopf-Menue — und genau der wird hier gemessen.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import WeatherScreen from '@/app/components/WeatherScreen';
import i18n from '@/i18n/i18n';

const STORAGE_LOCATIONS = 'aregoland_weather_locations';
const STORAGE_ACTIVE = 'aregoland_weather_active_id';

const NAV = {
  onBack: () => {},
  onOpenProfile: () => {},
  onOpenQRCode: () => {},
  onOpenSettings: () => {},
  onOpenHelp: () => {},
};

let root: Root | null = null;

/** `leer: true` mountet ohne gespeicherten Standort (Leer-Zustand). */
export async function mountWeather({ leer = false }: { leer?: boolean } = {}): Promise<void> {
  await i18n.changeLanguage('de');
  if (leer) {
    localStorage.removeItem(STORAGE_LOCATIONS);
    localStorage.removeItem(STORAGE_ACTIVE);
  } else {
    localStorage.setItem(STORAGE_LOCATIONS, JSON.stringify([
      { id: 'home', name: 'Berlin', shortLabel: 'BE, Deutschland', kind: 'home',
        latitude: 52.52, longitude: 13.405, timezone: 'Europe/Berlin' },
    ]));
    localStorage.setItem(STORAGE_ACTIVE, 'home');
  }

  // Die App darunter (#root) ausblenden — sonst misst der Test ihren Kopf mit.
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';

  const host = document.createElement('div');
  host.id = 'weather-host';
  host.style.height = '100vh';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(WeatherScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 80));
}

export async function unmountWeather(): Promise<void> {
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = '';
  root?.unmount();
  root = null;
  document.getElementById('weather-host')?.remove();
}
