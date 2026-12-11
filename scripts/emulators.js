#!/usr/bin/env node
// Starts the local dev emulators (Auth, Firestore, Storage, Functions) with:
//  - their own temp folder, so nothing else (like the test suite) can delete
//    uploaded files out from under them;
//  - saved data: everything is loaded from ./emulator-data at start and saved
//    back there when you stop the emulators with Ctrl+C.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const tmp = resolve(root, '.emulator-tmp', 'dev');
mkdirSync(tmp, { recursive: true });
const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp };

const data = resolve(root, 'emulator-data');
const importFlag = existsSync(resolve(data, 'firebase-export-metadata.json')) ? `--import="${data}" ` : '';
const cmd = `npx firebase emulators:start --project demo-wwss --only auth,firestore,storage,functions ${importFlag}--export-on-exit="${data}"`;
const child = spawn(cmd, { stdio: 'inherit', env, shell: true, cwd: root });
child.on('exit', (code) => process.exit(code ?? 0));
