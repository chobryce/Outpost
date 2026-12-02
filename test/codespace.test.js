import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePortPublic } from '../server/codespace.js';

const CS = { CODESPACES: 'true', CODESPACE_NAME: 'curly-meme' };
const opts = (env, run) => { const lines = []; return { lines, o: { env, run, pause: 2, log: (l) => lines.push(l) } }; };

test('codespace port: does nothing outside a codespace, or when turned off', async () => {
  const calls = [];
  const run = async (a) => { calls.push(a); return '[]'; };
  assert.equal(await makePortPublic(3000, opts({}, run).o), 'skipped');
  assert.equal(await makePortPublic(3000, opts({ ...CS, CODESPACE_PUBLIC_PORT: '0' }, run).o), 'skipped');
  assert.equal(calls.length, 0);
});

test('codespace port: sets public, checks it, and retries if it flipped back', async () => {
  const calls = [];
  let checks = 0;
  const run = async (a) => {
    calls.push(a.join(' '));
    if (a.includes('--json')) return JSON.stringify([{ sourcePort: 3000, visibility: ++checks < 2 ? 'private' : 'public' }]);
    return '';
  };
  const { lines, o } = opts(CS, run);
  assert.equal(await makePortPublic(3000, o), 'public');
  assert.equal(calls.filter((c) => c === 'codespace ports visibility 3000:public -c curly-meme').length, 2);
  assert.match(lines.at(-1), /public/);
});

test('codespace port: explains how to do it by hand when gh is missing or keeps failing', async () => {
  let n = 0;
  const missing = async () => { n++; throw new Error('spawn gh ENOENT'); };
  const a = opts(CS, missing);
  assert.equal(await makePortPublic(3000, a.o), 'failed');
  assert.equal(n, 1); // no point retrying without the CLI
  assert.match(a.lines[0], /Ports tab/);
  const denied = async () => { throw new Error('HTTP 403'); };
  const b = opts(CS, denied);
  assert.equal(await makePortPublic(3000, { ...b.o, tries: 3 }), 'failed');
  assert.match(b.lines[0], /HTTP 403/);
});
