import { cpSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const src = 'public';
const files = readdirSync(src);

let count = 0;
for (const f of files) {
  const full = join(src, f);
  if (statSync(full).isFile()) {
    cpSync(full, f);
    console.log('✅ copied:', f);
    count++;
  }
}
console.log(`Done — ${count} files`);
