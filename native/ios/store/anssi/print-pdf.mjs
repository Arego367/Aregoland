/* global console */
// Prints the French ANSSI attachments (3375ax) to PDF with the repo's Playwright Chromium.
import { chromium } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const docs = ['presentation-entreprise', 'brochure-commerciale', 'brochure-technique', 'manuel-utilisateur'];
const browser = await chromium.launch();
const page = await browser.newPage();
for (const name of docs) {
  await page.goto(pathToFileURL(join(here, `${name}.html`)).href);
  await page.pdf({ path: join(here, `${name}.pdf`), format: 'A4', margin: { top: '18mm', bottom: '18mm', left: '18mm', right: '18mm' } });
  console.log(`${name}.pdf`);
}
await browser.close();
