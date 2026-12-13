import { EventEmitter } from 'node:events';

// Only display categories cross this channel. The report and audio requests never
// await a subscriber, and the last category lives only as long as the report.
export function overviewActivity() {
  const events = new EventEmitter();
  const latest = new Map();
  function track(key, res) {
    res.once('close', () => latest.delete(key));
    return category => {
      if (res.destroyed || latest.get(key) === category) return;
      latest.set(key, category);
      events.emit(key, category);
    };
  }
  function subscribe(key, res) {
    res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
    res.flushHeaders();
    const send = category => {
      if (!res.destroyed && !res.writableEnded) res.write('data: '+JSON.stringify(category)+'\n\n');
    };
    events.on(key,send);
    if (latest.has(key)) send(latest.get(key));
    const timer = setTimeout(()=>res.end(),60000);
    timer.unref();
    res.once('close',()=>{clearTimeout(timer);events.off(key,send);});
  }
  return {track,subscribe};
}
