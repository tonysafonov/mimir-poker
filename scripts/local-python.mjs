// npm runs on Windows too. Build and read wheel metadata with the same interpreter.
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const python = resolve('backend/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
execFileSync(python, process.argv.slice(2), { stdio: 'inherit' });
