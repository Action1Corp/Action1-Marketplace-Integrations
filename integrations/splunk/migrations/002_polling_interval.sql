INSERT INTO settings(key,value) VALUES ('CronSchedule_splunk','*/15 * * * *') ON CONFLICT(key) DO NOTHING;
UPDATE settings SET value='*/15 * * * *'
WHERE key='CronSchedule_splunk' AND value<>'' AND value NOT IN (
  '*/5 * * * *','*/10 * * * *','*/15 * * * *','*/20 * * * *','*/30 * * * *',
  '0 * * * *','0 */2 * * *','0 */4 * * *','0 */12 * * *','0 0 * * *'
);
