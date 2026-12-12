# Duplicate readout ingestion implementation

## Behavior

Known-competitor readouts now go through the authenticated server endpoint
`POST /api/firestore/competitions/:competitionId/readouts/:receiptId/ingest`.
Its Admin SDK transaction checks for an exact match among that competitor's
processed receipts before writing the new result.

An exact duplicate requires all of the following to match: competitor ID, SI
number, card series, start time, finish time, punch codes, punch times, and raw
payload. A duplicate returns the existing receipt and competitor without
writing a new receipt or changing competitor data, `publicResults`, or
competition counters. The new capture remains in local history as
`DUPLICATE_READOUT` / `issueState: NONE`, displayed as blue **Redan avläst**.

The same-receipt-ID replay check remains ahead of duplicate detection and
retains its prior payload comparison. Unknown-card receipts and RunnerDB
auto-create continue to use their existing paths.

## Files changed

- `server.ts` — authenticated ingestion route and official-role write gate.
- `src/server/readoutIngestion.ts` — validation, exact-match lookup, replay
  handling, and atomic result/receipt transaction.
- `src/server/readoutIngestion.test.ts` — emulator tests for duplicates,
  changed punch data, concurrent captures, and same-ID replay.
- `src/utils/readoutDuplicate.ts` — exact processed-receipt matcher.
- `src/utils/readoutDuplicate.test.ts` — exact-match and partial-match cases.
- `src/firebase.ts` — sends known-competitor readouts through the server route
  and handles duplicate outcomes.
- `src/services/offlineReadoutQueue.ts` — carries duplicate result metadata.
- `src/services/readoutHistoryStore.ts` — creates the informational duplicate
  history update.
- `src/services/readoutHistoryStore.test.ts` — verifies the blue, non-outstanding
  history classification.
- `src/App.tsx` — updates the captured history row from the duplicate outcome.

## Verification

- `npm run build` — passed.
- `npm run lint` — passed.
- `npx vitest run src --testTimeout 20000` — passed: 182 tests; 25 skipped.
- Firestore emulator ingestion tests — passed: 4/4.

The build emitted existing Vite configuration and large-chunk warnings; the
build completed successfully.

## Exact replay migration phase 2

Exact replay validation now has a transport-independent raw payload digest
while preserving legacy compatibility.

### Replay identity

The same `clientReadoutId` remains an exact replay only when:

- the logical payload fields match
- the current owner matches the replay owner
- the raw payload matches

Raw payload matching uses:

- `rawPayloadDigest` when the receipt and request both have one
- legacy `rawHex` comparison when the receipt has no digest

The digest is SHA-256 over the full raw payload. `rawHex` remains stored in
truncated audit form for existing compatibility.

### Legacy receipts

Receipts created before this phase have no `rawPayloadDigest`.

They remain replayable through exact `rawHex` comparison. They are not
rewritten and do not need a backfill.

New receipts store `rawPayloadDigest` in addition to `rawHex`.

### Owner handling

Exact replay owner validation uses:

- `currentCompetitorId` when valid
- `competitorId` as the legacy fallback
- no owner check for `UNKNOWN` receipts

Reassigned processed receipts therefore replay against their current owner.

### Scope

This phase changes exact replay validation only.

It does not change:

- cross-readout duplicate detection
- Firestore receipt queries
- readout processing
- USB/WebSerial/Reader BT adapters

### Remaining blockers before Phase 3

- Cross-readout duplicate detection still depends on rawHex.
- Logical fingerprint integration is not yet active.
- Concurrent ingestion does not yet have a deterministic logical uniqueness
  key.
- A stored logical fingerprint or transaction lock is still required for
  atomic cross-readout uniqueness.

## Logical duplicate migration phase 3

Cross-readout duplicate detection now uses the transport-independent logical
fingerprint.

### Matching behavior

A processed receipt is a logical duplicate when:

- the competition is the same
- the resolved current owner is the same
- SI number and card series match
- normalized check/start/finish times match
- canonical punch pairs match

RawHex, source, stationCode, capture time, and capture sequence are excluded.

### Owner resolution

The fingerprint uses:

- `currentCompetitorId` when valid
- `competitorId` as the legacy fallback
- `<UNOWNED>` for receipts without a valid owner

The ingestion path queries receipts by both original and current owner and
deduplicates the combined candidate set by receipt ID.

### USB and Reader BT

USB and Reader BT readouts with the same logical card contents now match as
duplicates even when their rawHex values differ.

### Exact replay

The same `clientReadoutId` remains a separate exact replay check. It retains
rawHex/digest validation and current-owner validation.

### Concurrency

This phase does not establish atomic logical uniqueness.

Two concurrent requests can still both pass the logical duplicate check before
either receipt is written. The existing ingestion transaction serializes
receipt writes but does not yet have a deterministic logical uniqueness key.

### Remaining blockers before Phase 4

- Add a deterministic logical uniqueness key or transaction lock.
- Define a migration/backfill strategy for a stored fingerprint.
- Decide whether concurrent logical duplicate ingestion should be blocked
  by a key document or by a transaction-level uniqueness mechanism.

## Autocreate migration phase 4

The RunnerDB autocreate path now uses transport-independent logical matching
for cross-readout duplicate detection.

### Before

Autocreate queried readout receipts by:

- `siNumber`
- `rawHex`

It then compared rawHex inside `receiptMatchesLogicalPayload`.

This made USB and Reader BT readouts with identical logical contents look
different.

### After

Autocreate queries readout receipts by `siNumber` only.

Each candidate is compared with the proposed readout using:

- `competitionId`
- resolved current owner
- SI number
- card series
- normalized check/start/finish
- canonical punch pairs

RawHex is not part of logical matching.

### Ownership

The candidate owner is resolved through:

- valid `currentCompetitorId`
- legacy `competitorId` fallback
- `<UNOWNED>` for an invalid or missing owner

An unowned receipt:

- is actorUid-scoped
- can return `UNKNOWN` for the same logical payload
- cannot be attached to an unrelated competitor
- cannot be treated as a processed readout without a valid owner

A reassigned receipt:

- matches through `currentCompetitorId`
- is not attached to the former original owner

### Exact replay

The same `clientReadoutId` still uses exact replay validation:

- rawHex/digest identity
- current-owner validation
- existing receipt payload validation

Exact replay behavior is unchanged from Phase 2.

### Concurrency limitation

Phase 4 does not introduce a deterministic logical uniqueness key.

Concurrent autocreate attempts can still race:

- both can read no matching receipt
- both can prepare the same logical creation

The existing Firestore transaction may serialize some attempts, but this phase
does not guarantee atomic logical uniqueness.

Do not treat the current implementation as proof of atomic concurrent
deduplication. A deterministic logical-key document or transaction-level
uniqueness mechanism is required before claiming that guarantee.

## Logical uniqueness preparation phase 5A

Phase 5A adds pure key-generation primitives only.

### Proposed key document

Collection:

```text
competitions/{competitionId}/logicalReadoutKeys/{keyHash}
```

Document fields:

- `keyHash`
- `clientReadoutId`
- `competitorId`
- `currentCompetitorId`
- `siNumber`
- `actorUid` (only for unowned scope)
- `createdAt`
- `schemaVersion`

The key hash is SHA-256 over a canonical JSON payload containing:

- the existing logical fingerprint
- actorUid only for unowned scope

The key hash is therefore derived from:

- competitionId
- resolved owner
- SI number
- card series
- normalized check/start/finish
- canonical punch pairs

### Transaction behavior for Phase 5B

When a new readout arrives:

1. Calculate the deterministic key hash.
2. Read `logicalReadoutKeys/{keyHash}`.
3. If absent, create the key document and receipt atomically.
4. If present, return the existing receipt or conflict.

The key document is the serialization point for concurrent readouts.

### Reassignment

The key uses `currentCompetitorId` when valid.

A reassignment changes the active owner, so the migration must:

- preserve the original owner in audit fields
- update or retire the old logical key alias
- create/update the current-owner key alias

This is intentionally not enabled in Phase 5A.

### Unowned receipts

Unowned receipts use `actorUid` in the key scope.

This prevents one actor from claiming another actor's unowned logical
readout.

### Legacy receipts

Legacy receipts without a key document remain valid.

Phase 5A does not backfill or rewrite existing receipts.

Phase 5B must decide whether legacy receipts are:

- migrated lazily on next replay
- backfilled in a controlled batch
- matched through the existing receipt query fallback

### Retry and rollback

The key document and receipt must be written in the same transaction.

If the transaction fails or times out:

- neither key nor receipt should be considered committed
- the caller may retry with the same clientReadoutId
- a timeout may require an explicit read-before-retry check

### Current Phase 5A scope

Phase 5A adds pure key helpers and tests only.

It does not:

- enable uniqueness enforcement
- create key documents
- change ingestion/autocreate
- change Firestore rules
- modify USB or Reader BT

### Remaining blocker before Phase 5B

Phase 5B requires a transaction-level decision for:

- key creation
- receipt creation
- reassignment alias updates
- legacy fallback
- timeout/retry reconciliation

## Logical key reservation phase 5B

Phase 5B adds a transaction service for the deterministic logical key
document. The service is not enabled by ingestion or autocreate.

### Reservation service

`reserveLogicalReadoutKeyAndReceipt()`:

1. Calculates the logical key hash.
2. Reads the key document and receipt document in one transaction.
3. If the key is absent and the receipt is absent:
   - creates the key document
   - creates the receipt
   - returns `RESERVED`
4. If the key exists:
   - validates the key document
   - reads the existing receipt
   - returns `ALREADY_EXISTS`
5. If the receipt exists but the key is absent:
   - returns `CONFLICT`
6. If the key document is malformed or owner/si fields disagree:
   - returns `CONFLICT`
7. If the transaction fails unexpectedly:
   - returns `RETRYABLE_ERROR`

The key and receipt are created in the same transaction, so a failed receipt
create cannot leave an orphan key.

### Reassignment alias service

`reassignLogicalReadoutKeyAlias()`:

- reads old key, new key, and receipt
- validates old owner/current owner
- creates the new key alias
- deletes the old key alias
- updates `currentCompetitorId`

The operation is transactionally atomic but remains disabled from production
readout reassignment.

### Rules

`/competitions/{competitionId}/logicalReadoutKeys/{keyHash}` is denied for
direct client read/write.

Admin SDK/trusted backend transactions bypass Firestore rules and are the only
allowed writers.

### Test coverage

The emulator test suite covers:

- concurrent claims for the same logical key
- exactly one `RESERVED`
- second request `ALREADY_EXISTS`
- failed receipt creation without an orphan key
- retry after timeout-style existing key
- reassignment alias migration
- unowned actor scope
- legacy receipt without a key

### Remaining blocker before activation

The service is not enabled by ingestion or autocreate.

Before activation:

- decide whether the logical key is a new required receipt field
- add a migration/backfill policy for legacy receipts
- add rules tests against the emulator
- verify timeout/retry behavior against a real Firestore deployment
- decide whether clientReadoutId conflict should be
  `ALREADY_EXISTS` or `CONFLICT`

## Phase 5B emulator verification stabilization

### Repeatable local command

Run `npm run test:emulator`. It starts only the Firestore emulator using
`firebase.test.json` and a `demo-` project ID, runs the test suite, then runs
the exported Firestore rules suites. It does not connect to production.

Vitest is limited to one worker and a 20-second test timeout. The single worker
avoids concurrent emulator load; Vitest still reports one worker per test file
over the course of the run, not 65 simultaneous workers.

### Reservation conflicts

Added emulator tests for:

- a logical key already owned by a different receipt
- a key whose referenced receipt is missing
- reusing a `clientReadoutId` with changed logical punch data

The existing receipt-without-key conflict test remains in place.

### Rules expression-limit investigation

The failing operation is the authorized READOUT result update in
`firestore.rules.test.ts`: it changes result status/times, readout timestamp,
and punch arrays on a competitor. The request matches
`/competitions/{competitionId}/competitors/{competitorId}` and
`isAllowedCompetitorUpdate()`. Firestore reports the 1000-expression limit
while evaluating that update. This is a valid test fixture and expected
permission, not an emulator-resource timeout.

The same `firestore.rules` file is deployed to production, so direct client
READOUT result updates following this rule path are at risk of being denied in
production as well. Trusted Admin SDK ingestion bypasses these client rules;
that does not make the direct-client rules path correct.

Safe reductions made without changing authorization or assignment conditions:

- Cache the competitor key set and the update diff instead of recomputing them.
- Reuse a single role-assignment `get()` rather than separate `exists()` and
  `get()` checks; reuse the role lookup for READOUT and manual-finish gates.
- Reuse the `getAfter()` result for active/retired assignment checks.
- Check the role-specific gates before the owner/admin fallback; the allowed
  predicate is unchanged.
- Remove the redundant super-admin check after `isAdmin()`, which already
  accepts any existing admin profile.

These reduce repeated work but do not bring the full READOUT result update
below the expression limit. Do not mask the error as an ordinary
permission-denied result. The smallest remaining candidate is a dedicated
field-level validator for the READOUT update whitelist, while retaining full
schema validation for owner/admin edits and preserving assignment checks.
Before adopting it, verify how legacy malformed competitor documents should
behave; omitting validation of unchanged legacy fields would alter their
update behavior.

### Results

`npm run test:emulator`:

- Vitest: **363 passed, 0 failed, 0 skipped** across 65 test files.
- Reservation tests, including all three added conflict cases: executed and
  passed.
- Rules suites: **3 passed, 1 failed**. Competitor deletion, public
  projection, and logical readout key rules passed; the core rules suite failed
  on the READOUT result update expression limit.
- The command exits nonzero because of that core rules failure.

The earlier broad-run timeouts were test-environment issues: the default
5-second per-test timeout and unconstrained parallel workers were inadequate
for emulator-backed Firestore transactions. With one worker and a 20-second
timeout, the full Vitest suite passed. No production ingestion, adapter, or
Phase 5C activation changes were made.

### Remaining production blockers

- Resolve the production rules expression-limit failure without weakening
  authorization, field validation, or assignment consistency.
- Verify the rule fix against the full emulator rules suite.
- Define legacy-key migration and retry reconciliation before enabling
  uniqueness enforcement.
- Phase 5C remains disabled; production ingestion and autocreate do not reserve
  logical keys.
