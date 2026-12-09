// Heartbeat demonstrates a separate supervised process, not a job worker.
const emit = event => console.log(JSON.stringify({time: new Date().toISOString(), event, pid: process.pid, demo: true}));
emit('demo_worker_started');
const timer = setInterval(() => emit('demo_heartbeat_no_jobs_processed'), 10_000);
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  clearInterval(timer);
  emit('demo_worker_stopping');
  process.exit(0);
});
