# Shared part records

Verified records from chipsnitch's own runs, one per datasheet. `getPart` uses one
when the datasheet it downloads has the same sha256 as `source.sha256`, so that part
needs no model call. It still re-runs verification against the downloaded PDF, so a
record here is checked on your machine, not taken on trust.

Regenerate from a local cache with `npx tsx scripts/export-data.ts` (records below 0.8
confidence are left out). Pass `sharedData: false` to always extract.
