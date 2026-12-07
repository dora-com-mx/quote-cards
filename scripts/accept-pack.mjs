import {execFileSync} from 'node:child_process';
execFileSync('python3',['scripts/check-pack.py',...process.argv.slice(2)],{stdio:'inherit'});
