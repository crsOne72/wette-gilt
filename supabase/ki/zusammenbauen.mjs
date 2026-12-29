// Baut supabase/functions/ki/index.ts aus Rechenwerk, KI-Anleitung und Dienst.
// Nach jeder Änderung an engine.js, bauanleitung.js oder dienst.js:  node supabase/ki/zusammenbauen.mjs
// Danach die Edge Function neu veröffentlichen, sonst rechnen App und Server verschieden.
import { readFileSync, writeFileSync } from 'node:fs';
const lies = p => readFileSync(new URL(p, import.meta.url), 'utf8').trim();
const text = ['// @ts-nocheck', '// Automatisch erzeugt von supabase/ki/zusammenbauen.mjs. Nicht hier ändern.', lies('../../engine.js'), lies('bauanleitung.js'), lies('dienst.js')].join('\n\n') + '\n';
const ziel = new URL('../functions/ki/index.ts', import.meta.url);
if (process.argv.includes('--pruefen')) { if (readFileSync(ziel, 'utf8') !== text) { console.error('index.ts ist veraltet'); process.exit(1); } } else writeFileSync(ziel, text);
