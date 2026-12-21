import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { iconPng } from './pwa-icons.mjs';

const file = path => new URL(path,import.meta.url);
const index = readFileSync(file('./index.html'),'utf8')
  .replace('<html lang="en">','<html lang="en" data-api-root="/events/api">')
  .replace('</head>','<link rel="manifest" href="/events/manifest.webmanifest"><link rel="apple-touch-icon" href="/events/icon-180.png"></head>')
  .replace('<script src="app.js">','<script src="/events/push-ui.js"></script><script src="/events/app.js">');

mkdirSync(file('./vercel-output/events/'),{recursive:true});
writeFileSync(file('./vercel-output/events/index.html'),index);
copyFileSync(file('./app.js'),file('./vercel-output/events/app.js'));
for (const asset of ['sw.js','manifest.webmanifest','push-ui.js']) {
  copyFileSync(file(asset),file('./vercel-output/events/' + asset));
}
for (const size of [180,192,512]) writeFileSync(file('./vercel-output/events/icon-' + size + '.png'),iconPng(size));
