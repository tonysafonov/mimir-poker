// Vercel's project root is frontend. Only deploy Python sources, never backend data or .venv.
import { cpSync } from 'node:fs';
cpSync('../backend/app', 'demo-runtime/app', {
  recursive: true,
  filter: path => !path.includes('__pycache__') && !path.endsWith('.pyc'),
});
