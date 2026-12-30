-- pg_cron keeps every run forever, and the table of pg_net responses can keep the
-- space of rows it has already deleted. By 2026-12 the two took 650 MB of a
-- 500 MB quota. Once a month is enough: with two jobs every 30 seconds they stay
-- below about 300 MB in between.
-- VACUUM FULL gives the space back to the disk. It cannot run inside a
-- transaction block, so each statement is a job of its own.
select cron.schedule(
  'job-history-cleanup',
  '0 3 1 * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);
select cron.schedule('job-history-vacuum', '10 3 1 * *', 'vacuum full cron.job_run_details');
select cron.schedule('http-response-vacuum', '20 3 1 * *', 'vacuum full net._http_response');
