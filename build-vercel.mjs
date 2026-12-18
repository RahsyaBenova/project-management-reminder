import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const file = path => new URL(path,import.meta.url);
const index = readFileSync(file('./index.html'),'utf8')
  .replace('<html lang="en">','<html lang="en" data-api-root="/events/api">')
  .replace('src="app.js"','src="/events/app.js"');

mkdirSync(file('./vercel-output/events/'),{recursive:true});
writeFileSync(file('./vercel-output/events/index.html'),index);
copyFileSync(file('./app.js'),file('./vercel-output/events/app.js'));
