import { readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
for (const dir of ['site','site/nearby']) {
  for (const file of readdirSync(dir).filter(name=>name.endsWith('.js'))) {
    execFileSync(process.execPath,['--check',dir+'/'+file],{stdio:'inherit'});
  }
}
