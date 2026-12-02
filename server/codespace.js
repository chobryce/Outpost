// In a GitHub Codespace, forwarded ports start out private each time the codespace starts, and
// devcontainer.json has no setting to change that. So once the server is listening, ask GitHub to
// make the port public, then check that it stuck (a port that is still being set up can flip back
// to private) and try again if it didn't. Set CODESPACE_PUBLIC_PORT=0 in .env to leave it private.
import { execFile } from 'node:child_process';

const gh = (args) => new Promise((resolve, reject) => {
  execFile('gh', args, { timeout: 30_000 }, (err, stdout, stderr) => {
    if (err) reject(new Error((stderr || err.message || '').trim().split('\n').pop() || 'gh failed'));
    else resolve(stdout);
  });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function inCodespace(env = process.env) {
  return env.CODESPACES === 'true' && Boolean(env.CODESPACE_NAME);
}

/** Make `port` public in this codespace. Logs one line with the outcome; never throws. */
export async function makePortPublic(port, { env = process.env, run = gh, tries = 6, pause = 5000, log = console.log } = {}) {
  if (!inCodespace(env) || env.CODESPACE_PUBLIC_PORT === '0') return 'skipped';
  const name = env.CODESPACE_NAME;
  let last = '';
  await wait(Math.min(pause, 2000)); // let Codespaces notice the port first
  for (let i = 0; i < tries; i++) {
    try {
      await run(['codespace', 'ports', 'visibility', `${port}:public`, '-c', name]);
      await wait(pause / 2);
      const ports = JSON.parse(await run(['codespace', 'ports', '-c', name, '--json', 'sourcePort,visibility']));
      if (ports.some((p) => Number(p.sourcePort) === Number(port) && String(p.visibility).toLowerCase() === 'public')) {
        log(`  port ${port}: public, so anyone with the link can open the site`);
        return 'public';
      }
      last = 'it went back to private';
    } catch (err) {
      last = err.message;
      if (/command not found|ENOENT/.test(last)) break; // no GitHub CLI in this container
    }
    await wait(pause);
  }
  log(`  port ${port}: couldn't make it public automatically (${last || 'unknown error'}). In the Ports tab, right-click ${port}, then Port Visibility, then Public.`);
  return 'failed';
}
