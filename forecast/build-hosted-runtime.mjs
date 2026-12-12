// Prepare a dependency-only image. Each hosted forecast gets a fresh disposable fork.
import { Sandbox } from '@vercel/sandbox';
import { readFile } from 'node:fs/promises';

const name = process.argv[2];
if (!name) throw Error('Supply a new, versioned runtime name.');
const sb = await Sandbox.create({name, timeout: 30 * 60000, resources: {vcpus: 4},
  persistent: true, keepLastSnapshots: {count: 1, expiration: 0}, snapshotExpiration: 0});
try {
  await sb.writeFiles(await Promise.all(['requirements.txt','replay.py','engine.py'].map(async path => ({
    path, content: await readFile(new URL(path, import.meta.url)),
  }))));
  const cmd = await sb.runCommand({cmd:'bash',args:['-ec',`
    export PATH="$HOME/.local/bin:$PATH"
    curl -fsSL https://astral.sh/uv/install.sh | sh
    uv venv --python 3.11 /vercel/sandbox/venv
    export VIRTUAL_ENV=/vercel/sandbox/venv
    uv pip install --index-url https://download.pytorch.org/whl/cpu "$(grep '^torch==' requirements.txt)"
    uv pip install -r requirements.txt
    "$VIRTUAL_ENV/bin/python" -c "from engine import pipeline; pipeline()"
    uv cache clean
  `], stdout:process.stdout, stderr:process.stderr});
  if (cmd.exitCode !== 0) throw Error('Runtime build failed with exit '+cmd.exitCode);
  await sb.stop();
  console.log('Prepared runtime '+name);
} catch (error) {
  await sb.delete().catch(() => {});
  throw error;
}
