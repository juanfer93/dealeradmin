/** Next strictly future Friday at noon in Colombia, independent of server timezone. */
export const NEXT_RETENTION_FRIDAY_SQL = `(SELECT
  (CASE WHEN friday_noon>local_now THEN friday_noon ELSE friday_noon+interval '7 days' END)
    AT TIME ZONE 'America/Bogota'
  FROM (SELECT local_now,date_trunc('week',local_now)+interval '4 days 12 hours' AS friday_noon
    FROM (SELECT CURRENT_TIMESTAMP AT TIME ZONE 'America/Bogota' AS local_now) clock) calendar)`;
