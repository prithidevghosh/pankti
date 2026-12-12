// Run exactly the same Python service as the on-premise publisher, with per-run isolation.
import { Sandbox } from '@vercel/sandbox';
import { readFile } from 'node:fs/promises';

const modules = ['chronos_prep', 'service', 'engine', 'replay', 'local_calendar', 'datasets', 'evaluate_service',
  'menu_demand', 'count_policy', 'policy', 'rare_demand', 'ingredients', 'intake'];
export async function hostedForecast({input, orders, settings, restaurant, asOf, source}) {
  const sandbox = await Sandbox.fork({sourceSandbox: 'pankti-chronos-cpu-v1', persistent: false,
    networkPolicy: 'deny-all', timeout: 280000});
  try {
    const files = await Promise.all(modules.map(async name => ({
      path: name + '.py', content: await readFile(new URL('./' + name + '.py', import.meta.url)),
    })));
    await sandbox.writeFiles([...files, {path: 'daily.csv', content: input}, {path: 'settings.json', content: settings},
      ...(orders ? [{path: 'orders.csv', content: orders}] : [])]);
    const cmd = await sandbox.runCommand({cmd:'/vercel/sandbox/venv/bin/python',
      args:['service.py','--settings','settings.json','--restaurant',restaurant,'--input','daily.csv',
        '--as-of',asOf,'--source',source,'--output','result.json',...(orders ? ['--orders','orders.csv'] : [])],
      env:{HF_HUB_OFFLINE:'1',OPENBLAS_NUM_THREADS:'1'}});
    if (cmd.exitCode !== 0) {
      if ((await cmd.stderr()).includes('No unconstrained dish history'))
        throw Object.assign(Error('Insufficient dish history'), {stderr:'No unconstrained dish history'});
      throw Error('Hosted forecast exited with status '+cmd.exitCode);
    }
    const result = await sandbox.readFileToBuffer({path:'result.json'});
    if (!result) throw Error('Hosted forecast produced no result');
    return result;
  } finally {
    await sandbox.stop();
  }
}
