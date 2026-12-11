#!/usr/bin/env node
// Runs the test suite on its own emulators (firebase.test.json ports) AND its own
// temp folder. The Storage emulator keeps uploaded files in the system temp
// folder, so without this the tests' cleanup would delete files from the dev
// emulator you are clicking around in.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const tmp = resolve(import.meta.dirname, '..', '.emulator-tmp', 'test');
mkdirSync(tmp, { recursive: true });
const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp };

const cmd = 'npx firebase emulators:exec --config firebase.test.json --project demo-wwss --only firestore,storage,auth '
  + '"node --test --test-concurrency=1 --test-timeout=30000 tests/*.test.js"';
const child = spawn(cmd, { stdio: 'inherit', env, shell: true, cwd: resolve(import.meta.dirname, '..') });
child.on('exit', (code) => process.exit(code ?? 1));
