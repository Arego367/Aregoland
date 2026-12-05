// 5924 — the attachment storage row never shows an internal folder id.
//
// Before: Einstellungen → Haus → ANHANG-SPEICHER read „scfolder-f0fe6ea2-…" at a
// co-admin. The row took the name only from the list of folders whose provider
// chain this device can use — filled on a bridge device that holds the secrets
// (the founder), empty elsewhere — and fell back to the raw id.
// Guarded here:
//  1. getSpaceFolderName reads the synced folder index (every member holds it),
//     scoped to the house, and answers null for an empty name;
//  2. the row's name falls back to that index name, then to a neutral word —
//     never to the id;
//  3. the neutral word exists in the source language;
//  4. no component shows a folder id as a fallback name.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) failed++; };

const api = readFileSync('src/app/lib/space-cloud-api.ts', 'utf8');
const row = readFileSync('src/app/components/settings/SpaceAttachmentStorageSection.tsx', 'utf8');
const de = JSON.parse(readFileSync('src/i18n/locales/de.json', 'utf8'));

// 1 — the name from the index, for this house only.
const fn = api.match(/export function getSpaceFolderName\(spaceId: string, folderId: string\): string \| null \{([\s\S]*?)\n\}/);
check('getSpaceFolderName exists', !!fn);
check('it reads the folder index record', !!fn && /readSpaceRecord<SpaceIndexFolderRecord>\('folder', folderId\)/.test(fn[1]));
check('it refuses a record of another house', !!fn && /r\.spaceId !== spaceId/.test(fn[1]));
check('it never answers the id', !!fn && !/return folderId/.test(fn[1]));

// 2 — the row's fallback chain.
const name = row.match(/const currentName = currentFolderId\s*\?([\s\S]*?)\n\s*: null;/);
check('row name chain found', !!name);
check('row falls back to the index name', !!name && /getSpaceFolderName\(spaceId, currentFolderId\)/.test(name[1]));
check('row ends on the neutral word', !!name && /t\("hausSettings\.attachmentStorage\.unnamedFolder"\)\)\s*$/.test(name[1].trim()));
check('row never falls back to the id', !/\?\?\s*currentFolderId\b/.test(row) && !/\|\|\s*currentFolderId\b/.test(row));
check('row title is the name, not the id', /title=\{currentName \?\? ""\}/.test(row) && !/title=\{currentFolderId/.test(row));

// 3 — the neutral word.
const word = de?.hausSettings?.attachmentStorage?.unnamedFolder;
check('de has hausSettings.attachmentStorage.unnamedFolder', typeof word === 'string' && word.length > 0 && !/scfolder|id/i.test(word));

// 4 — no component falls back to a folder id as shown text.
const files = [];
const walk = (d) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx$/.test(e) && !/\.test\./.test(e)) files.push(p); } };
walk('src/app/components');
const bad = files.filter((p) => /(\?\?|\|\|)\s*[A-Za-z_.]*[Ff]olderId\b(?!\s*\?\?)/.test(readFileSync(p, 'utf8').replace(/\?\?\s*[A-Za-z_.]*[Ff]olderId\b\s*\?\?/g, '')));
check(`no component shows a folder id as fallback text${bad.length ? ` (${bad.join(', ')})` : ''}`, bad.length === 0);

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('attachment-folder-name: all green');
