export const logger = {
  info(message, meta = undefined) {
    if (process.env.NODE_ENV === 'test') return;
    console.log(JSON.stringify({ level: 'info', time: new Date().toISOString(), message, ...(meta ? { meta } : {}) }));
  },
  warn(message, meta = undefined) {
    if (process.env.NODE_ENV === 'test') return;
    console.warn(JSON.stringify({ level: 'warn', time: new Date().toISOString(), message, ...(meta ? { meta } : {}) }));
  },
  error(message, meta = undefined) {
    if (process.env.NODE_ENV === 'test') return;
    console.error(JSON.stringify({ level: 'error', time: new Date().toISOString(), message, ...(meta ? { meta } : {}) }));
  },
};
