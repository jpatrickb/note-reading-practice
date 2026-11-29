-- Retention (decision #11): delete sync records untouched for 400 days.
-- Run daily by .github/workflows/retention.yml against each environment's database.
--
-- `updated_at` is written by the Function on every PUT, so "untouched" means "nobody has pushed
-- progress for this sync code in 400 days". Reads don't extend retention.
--
-- The cutoff handles both epoch seconds and epoch milliseconds (anything above 1e11 is
-- milliseconds), so this doesn't silently delete nothing, or everything, if the unit ever changes.
DELETE FROM sync
WHERE updated_at < CASE
  WHEN updated_at >= 100000000000
    THEN CAST(strftime('%s', 'now', '-400 days') AS INTEGER) * 1000
  ELSE CAST(strftime('%s', 'now', '-400 days') AS INTEGER)
END;
