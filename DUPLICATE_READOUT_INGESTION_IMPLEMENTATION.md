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

The failing operation is an authorized READOUT update to a competitor result.
It matches `/competitions/{competitionId}/competitors/{competitorId}` and
reaches `isAllowedCompetitorUpdate()`. The rule unconditionally ran
`isValidCloudCompetitor(next)`, which revalidated the complete competitor
schema—including fields the READOUT was not allowed to change—before checking
the role-specific write whitelist. That large validator, combined with the
common identity, timestamp, and parent checks, exceeded Firestore's
1000-expression budget. In paired SI reassignment batches, running the same
full validator alongside the assignment `getAfter()` consistency checks also
consumed the shared budget.

The rule now dispatches mutually exclusive narrow update shapes before its
full-schema fallback:

- READOUT result updates retain the result-field whitelist and validate status,
  time bounds, readout timestamp, punch-array sizes, matching lengths, and the
  first punch pair's types.
- READOUT rental-return updates retain their two-field whitelist, require a
  boolean value, and still require the READOUT role.
- SI/card-series-only changes validate the identity values and still require
  the owner/admin authorization plus the existing paired active/retired
  assignment checks using `getAfter()`.
- Manual-finish and general owner/admin changes still require
  `isValidCloudCompetitor(next)`.

The common verified-user, ID, immutable identity/ownership, update timestamp,
billing-field, parent-competition, and assignment-consistency checks remain.
No new writable fields or roles were added. Narrow branches validate the
fields they can change rather than revalidating unrelated unchanged fields;
this avoids the expression overrun while preserving the field-level write
restrictions. Tests specifically reject invalid result values and unauthorized
competitor edits without treating the expression limit as a successful deny.

### Results

Latest `npm run test:emulator` results:

- Vitest: **371 passed, 0 failed, 0 skipped** across 65 test files.
- Reservation tests, including all three added conflict cases: executed and
  passed.
- Rules suites: **4 passed, 0 failed**. This includes the core READOUT result,
  rental/billing, SI reassignment, and unauthorized-update assertions.
- The emulator command completed successfully.

The earlier broad-run timeouts were test-environment issues: the default
5-second per-test timeout and unconstrained parallel workers were inadequate
for emulator-backed Firestore transactions. With one worker and a 20-second
timeout, the full Vitest suite passed. No production ingestion, adapter, or
Phase 5C activation changes were made.

### Remaining production blockers

- Define legacy-key migration and retry reconciliation before enabling
  uniqueness enforcement.
- Keep atomic-key reservation disabled until the Phase 5C reassignment and
  rollout blockers below are resolved.

## Phase 5C controlled opt-in preparation

### Feature gate

`ENABLE_ATOMIC_LOGICAL_READOUT_KEYS` is read by server-side ingestion code and
enables reservation only when its value is exactly `true`. An unset variable
or any other value uses the legacy behavior. `.env.example` sets it to
`false`; no deployment configuration enables it.

### Integrated ingestion paths

The gate covers both trusted server paths:

- `ingestReadout` for an existing competitor.
- RunnerDb autocreate, including actor-scoped `UNKNOWN` receipts.

When enabled, each path computes the logical key from the canonical
fingerprint and effective current owner. The reservation and receipt creation
share the Firestore transaction with the related result/competitor writes.
When disabled, the reservation service is not called, no key documents are
created, and the previous receipt write shape and duplicate path are retained.

Exact `clientReadoutId` replay validation still runs before logical
reservation. Digest/rawHex checks, receipt history, and existing logical
duplicate lookups remain in place. The logical key therefore handles
concurrent requests that both pass the pre-existing duplicate lookup; it does
not replace exact replay validation or historical receipts.

Reservation outcomes are handled explicitly:

- `RESERVED`: continue the outer transaction.
- `ALREADY_EXISTS`: validate and return the referenced receipt as a
  duplicate/replay.
- `CONFLICT`: return a conflict without creating result or competitor data.
- `RETRYABLE_ERROR`: return a retryable service error.

Because reservation and receipt/result writes share one transaction, aborts
leave no orphan key. Legacy receipts without keys remain readable and are
checked by the existing logical duplicate query; no historical backfill is
performed.

### Verification

Latest validation after Phase 5C integration:

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite configuration and chunk-size
  warnings remain.
- `npm run test:emulator` — passed: **371 tests across 65 files, 0 failed,
  0 skipped**; Firestore rules suites **4 passed, 0 failed**.
- Emulator coverage includes disabled-mode no-key behavior, enabled
  concurrent ingestion/autocreate, retries, transaction rollback, conflict
  handling, and actor-scoped unowned receipts.

### Remaining blockers before activation

- Validate the rollout and retry/error monitoring against the production
  Firestore deployment. Emulator verification does not establish production
  latency or transient-error rates.
- Keep the feature flag unset or `false` until those checks and the rollout
  plan are complete.

## Phase 5D reassignment alias integration

The authoritative `reassignReadoutResult` workflow now calls the transaction-
aware `reassignLogicalReadoutKeyAliasInTransaction` helper from its existing
Firestore transaction. The old and new keys, receipt owner update, competitor
result changes, public projections, and correction audit therefore commit or
roll back together.

### Behavior

- With `ENABLE_ATOMIC_LOGICAL_READOUT_KEYS` disabled, reassignment retains its
  prior transaction behavior and does not read or mutate logical-key documents.
- With the flag enabled, the transaction computes the old key from the receipt's
  resolved current owner and the new key from the target owner. It atomically
  creates the new alias and deletes the old alias before updating
  `currentCompetitorId`.
- A missing old alias is treated as a legacy receipt and reassignment proceeds
  without creating a key.
- An occupied target alias is a conflict. The transaction aborts, preserving
  the old alias, receipt owner, competitor results, public results, and audit
  history.
- Reassigning to the current owner remains a 400 error. Retrying the same
  `operationId` returns `REPLAYED` and does not move the alias again.
- Original `competitorId`, `rawPayloadDigest`, `rawHex`, and all other receipt
  audit fields remain unchanged.

### Verification

The reassignment emulator tests cover successful alias movement, concurrent
same-operation retries, simultaneous requests with distinct operation IDs,
target-key conflict and rollback, missing aliases on legacy receipts,
same-owner behavior, retry idempotency, and the disabled flag. The existing
alias-service tests continue to cover the standalone transaction wrapper.

Final validation:

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite configuration and chunk-size
  warnings remain.
- `npm run test:emulator` — passed: **377 tests across 65 files, 0 failed,
  0 skipped**; Firestore rules suites **4 passed, 0 failed**.

### Remaining blockers before activation

- Validate production Firestore transaction retry/error rates and define
  operational monitoring before setting the flag to `true`.

## UNKNOWN receipts and Direct Entry promotion phase 5F

### UNKNOWN receipt creation

The client `submitReadoutToFirestore()` path no longer writes an UNKNOWN
receipt directly. It calls the authenticated trusted endpoint
`POST /api/firestore/competitions/:competitionId/readouts/:receiptId/unknown`,
which validates the caller and writes through `ingestUnknownReadout()`.

- With `ENABLE_ATOMIC_LOGICAL_READOUT_KEYS=false`, the server writes the
  existing UNKNOWN receipt shape and does not create a key.
- With the flag enabled, the server resolves the actor-scoped logical key and
  creates the key and UNKNOWN receipt in one transaction. Equivalent USB and
  Reader BT payloads with different rawHex values resolve to one receipt.
- Same-ID replays still validate logical payload and raw payload identity.
- Unowned receipts remain scoped to the receipt's authenticated `ownerUid`.
- RunnerDb autocreate remains a trusted server path and reserves keys when
  enabled.

### Direct Entry promotion

When enabled, `createCompetitorWithAssignment()` calls
`reassignLogicalReadoutKeyAliasInTransaction()` inside the promotion
transaction. The transaction moves an actor-scoped UNKNOWN alias to the new
competitor alias while promoting the receipt and creating the competitor,
assignment, and result. The original receipt ID, `rawHex`, digest, and other
audit payload fields are retained.

- A missing old alias is treated as `LEGACY_NO_KEY`; the receipt is promoted
  without inventing a key or owner.
- An occupied target alias returns a conflict and rolls back promotion writes.
- A retry of the same successful Direct Entry request is validated against the
  existing receipt, competitor, and assignment and returns without duplicating
  counters or records.
- With the flag disabled, promotion does not read or write logical key
  documents and retains the legacy behavior.

### Remaining bypass and rollout blockers

- At Phase 5F completion, existing Firestore rules still allowed authorized
  clients to create `readoutReceipts` with status `UNKNOWN`. Phase 5G below
  fences that direct-client bypass.
- Historical/keyless UNKNOWN receipts remain compatible but are not
  backfilled. Promotion of a keyless receipt deliberately does not create an
  alias.
- Production monitoring, timeout/error rates, and the staging rollout remain
  unverified. Keep the feature flag disabled until the direct-client rules
  bypass is addressed and operational checks are completed.

### Verification

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite configuration and large-chunk
  warnings remain.
- `npm run test:emulator` — passed: **382 tests passed, 0 failed, 0 skipped**
  across 65 test files; Firestore rules suites **4/4 passed**.
- Added emulator coverage for concurrent transport-equivalent UNKNOWN
  readouts, actor-scoped isolation, changed-payload exact replay conflict,
  flag-disabled writes, alias movement, concurrent/retried promotion,
  occupied-target rollback, and enabled legacy keyless promotion.

## Direct UNKNOWN receipt write fence phase 5G

### Client/server write-path audit

| Path | Classification | Behavior |
| --- | --- | --- |
| `submitReadoutToFirestore()` through the offline queue | Trusted server write | The browser queues readouts locally when offline and calls the authenticated server endpoint when delivering; it does not write `readoutReceipts` directly. |
| `ingestUnknownReadout()` | Trusted server write | Creates UNKNOWN receipts, with key reservation when the flag is enabled. |
| RunnerDb `readoutAutocreate` | Trusted server write | Creates UNKNOWN or PROCESSED receipts through an Admin SDK transaction. |
| Known-competitor `ingestReadout` | Trusted server write | Creates PROCESSED receipts and updates results transactionally. |
| Direct Entry promotion | Trusted server write | Updates the existing UNKNOWN receipt to PROCESSED in the competitor-creation transaction. |
| Readout reassignment | Trusted server write | Updates `currentCompetitorId` alongside result and alias changes in the reassignment transaction. |
| Readout deletion workflow | Trusted server write | Deletes eligible result/competitor records through the server; it retains the readout receipt for audit. |
| Browser-side receipt queries | Legitimate client read | Used for deletion-impact checks and existing read/history permissions; no receipt mutation occurs in these paths. |
| Direct client PROCESSED receipt creation | Legacy/unused capability | Rules retain the pre-existing PROCESSED create permission for compatibility. No active UI/offline-queue write path was found. |
| Direct client UNKNOWN receipt creation | Legacy bypass removed | Firestore rules now deny it for every client, including authenticated readout officials and admins. |
| Direct client receipt update/delete | Unused and denied | Rules continue to deny both operations; trusted backend transactions bypass client rules. |

### Rule change and compatibility

The receipt create rule now additionally requires
`incoming().status == 'PROCESSED'`. The rest of the create validation and role
checks remain unchanged. Consequently:

- Authorized and unauthorized client attempts to create UNKNOWN receipts are
  denied.
- Existing receipt reads and PROCESSED client create behavior are unchanged.
- Direct client receipt updates and deletes remain denied.
- Trusted Admin SDK ingestion, promotion, reassignment, and result processing
  continue to operate outside client security rules.

The offline queue still stores readouts locally and retries the trusted
`submitReadoutToFirestore()` delivery path; it does not depend on direct client
UNKNOWN creation.

### Verification

- Rules tests cover authorized and unauthorized UNKNOWN create denial, an
  Admin SDK-style trusted backend UNKNOWN write, authorized UNKNOWN receipt
  reads, unchanged protected-read behavior, denied client receipt updates, and
  unchanged PROCESSED client create behavior.
- The server ingestion emulator tests exercise trusted Admin SDK UNKNOWN
  creation through both flag states.
- `npm run lint` — passed.
- `npm run build` — passed; existing Vite configuration and large-chunk
  warnings remain.
- `npm run test:emulator` — passed: **382 tests, 0 failed, 0 skipped** across
  65 test files; Firestore rules suites **4/4 passed**.

### Remaining blockers before staging activation

- Direct client UNKNOWN creation is denied at this phase. The subsequent
  Phase 5G.1 section removes the remaining direct PROCESSED creation grant.
- Legacy/keyless receipts and production transaction monitoring remain the
  rollout concerns documented in Phase 5F. Keep the feature flag disabled
  until the existing staging readiness checks are completed.

## Complete receipt creation fence phase 5G.1

### Write-path re-audit

No active browser workflow requires direct Firestore receipt creation:

- The offline readout queue persists pending readouts locally and delivers
  them through `submitReadoutToFirestore()` to the trusted server endpoint.
- The Readout Dashboard and hardware/Start Corral workflows use that queue;
  no direct receipt create was found.
- Direct Entry submits to the trusted server workflow, which promotes the
  existing UNKNOWN receipt in the same transaction as competitor creation.
- Browser receipt references found in `src/firebase.ts` are reads for
  deletion-impact checks, not mutations.

Authoritative receipt writes remain server-side:

- Known-competitor ingestion and UNKNOWN ingestion use the trusted readout
  ingestion service.
- RunnerDb autocreate creates UNKNOWN or PROCESSED receipts through an
  Admin SDK transaction.
- Direct Entry promotion updates an existing receipt server-side.
- Reassignment updates the receipt owner server-side with the result and key
  alias changes.
- The readout deletion workflow operates server-side and retains the receipt
  for audit history.

Therefore the legacy direct-client PROCESSED create grant is also unused and
has been removed. Receipt reads remain authorized as before; client updates
and deletes remain denied.

### Rule and test changes

The `readoutReceipts` rule now uses `allow create: if false`. This denies
direct client creates for both UNKNOWN and PROCESSED receipts, regardless of
client role. The obsolete client-side receipt schema validator was removed.
Trusted Admin SDK writes bypass client security rules and continue using the
existing server ingestion transactions.

Emulator rules tests now verify:

- Authorized PROCESSED and UNKNOWN client creates are denied.
- Unauthorized client receipt creation is denied.
- A trusted backend context can create UNKNOWN receipts, and authorized
  receipt reads still succeed while protected reads remain denied.
- Client updates and deletes remain denied.
- Server Admin SDK tests still create known-competitor receipts, UNKNOWN
  receipts, and RunnerDb autocreate receipts; Direct Entry promotion and
  reassignment integration tests remain passing.
- Normal ingestion and autocreate with
  `ENABLE_ATOMIC_LOGICAL_READOUT_KEYS=false` continue to create receipts and
  process results without logical key documents.

### Phase 5G.1 validation

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite configuration and large-chunk
  warnings remain.
- `npm run test:emulator` — passed: **382 tests, 0 failed, 0 skipped** across
  65 test files; Firestore rules suites **4/4 passed**.

### Remaining blockers before staging activation

- All direct client receipt creation is denied; no active browser or offline
  workflow depends on it.
- The atomic logical-key flag remains disabled by default. Legacy/keyless
  receipt compatibility, production transaction monitoring, and staging
  rollout checks remain before activation.

## Historical receipt consistency inventory phase 5H

### Utility

Added a read-only Firestore inventory service in
`src/server/readoutConsistencyInventory.ts` and CLI entry point in
`scripts/readoutConsistencyInventory.ts`. It reads, but never writes:

- `competitions/{competitionId}/readoutReceipts`
- `competitions/{competitionId}/logicalReadoutKeys`
- `competitions/{competitionId}/competitors`
- `competitions/{competitionId}/readoutCorrections`
- `competitions/{competitionId}/readoutDeletions`

The inventory can inspect one competition or all competitions:

```powershell
$env:FIREBASE_PROJECT_ID = 'your-staging-project'
$env:GOOGLE_APPLICATION_CREDENTIALS = 'C:\path\to\read-only-service-account.json'
npm run inventory:readouts -- --competition evt_staging
npm run inventory:readouts -- --all
```

`FIREBASE_PROJECT_ID` is required; the CLI does not infer a project. Use
read-only staging credentials. The all-competition mode enumerates competition
documents and reads each competition's receipt, key, competitor, and
reassignment collections. The report marks its consistency as
`BEST_EFFORT_NON_TRANSACTIONAL_READ`; run it during a quiet period and rerun
before activation because the collections are not read from one transaction.

### Findings and severity

- **INFO** — current ownership was recovered from applied reassignment history.
- **WARNING** — a non-reassigned receipt has no logical key, consistent with a
  receipt created before key reservation was activated.
- **BLOCKER** — logical duplicates, missing reassignment aliases, missing
  receipt references, invalid/mismatched key hashes or ownership, stale
  `currentCompetitorId`, conflicting reassignment history, invalid actor scope,
  or a receipt whose logical fingerprint cannot be verified.

`duplicateCount` counts duplicate logical-identity groups;
`orphanCount` counts distinct invalid/dangling key and orphan
reassignment-history documents.
`ownershipInconsistencies` counts findings related to ownership or alias
consistency. Each competition report includes counts, a `blockerCount`, the
full `blockers` list, and all `findings`. The top-level `totals` aggregates
these counts.

### Example report (synthetic)

```json
{
  "generatedAtIso": "2026-12-12T18:00:00.000Z",
  "scope": "competition",
  "consistency": "BEST_EFFORT_NON_TRANSACTIONAL_READ",
  "competitionCount": 1,
  "totals": {
    "receiptCount": 2,
    "keyCount": 1,
    "duplicateCount": 1,
    "orphanCount": 0,
    "ownershipInconsistencies": 0,
    "blockerCount": 1
  },
  "competitions": [
    {
      "competitionId": "evt_example",
      "receiptCount": 2,
      "keyCount": 1,
      "duplicateCount": 1,
      "orphanCount": 0,
      "ownershipInconsistencies": 0,
      "blockerCount": 1,
      "blockers": [
        {
          "severity": "BLOCKER",
          "code": "DUPLICATE_LOGICAL_READOUT",
          "message": "Multiple receipts have the same canonical logical readout identity.",
          "relatedIds": ["ro_one", "ro_two"]
        }
      ],
      "findings": [
        {
          "severity": "BLOCKER",
          "code": "DUPLICATE_LOGICAL_READOUT",
          "message": "Multiple receipts have the same canonical logical readout identity.",
          "relatedIds": ["ro_one", "ro_two"]
        },
        {
          "severity": "WARNING",
          "code": "RECEIPT_WITHOUT_LOGICAL_KEY",
          "message": "Receipt has no logical key; this may be a pre-activation receipt.",
          "receiptId": "ro_two"
        }
      ]
    }
  ]
}
```

### Synthetic tests and remaining blockers

Added synthetic-history tests for duplicate logical receipts, legacy receipts
without keys, orphan keys, key fingerprint mismatch, stale reassigned owners,
missing reassignment aliases, invalid unowned actor IDs, consistent reassigned
aliases, and one/all competition scopes.

No staging or production Firestore data was read for this implementation.
Before activation, run the utility against staging with read-only credentials,
review and resolve all BLOCKER findings, and retain the generated report. The
feature flag remains disabled until that inventory and the existing staging
monitoring checks are complete.

Validation:

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite configuration and large-chunk
  warnings remain.
- `npm test` — passed: **322 passed, 63 skipped**. The skips are emulator-only
  tests not run by the non-emulator `npm test` command.
- `npm run inventory:readouts -- --help` — passed without connecting to
  Firestore.

## Phase 5H.1 configured-project follow-up

The configured project is `ai-studio-applet-webapp-72c01`. Its configured
Firestore database is
`ai-studio-kopiaavoksekreta-4d24d0cc-1fd7-4b98-ba1a-8c6f95c187df`. These
values come from the repository Firebase configuration. The inventory CLI
requires `FIREBASE_PROJECT_ID` and `FIRESTORE_DATABASE_ID` to be set explicitly
to these values; it does not read `.firebaserc` or the database name in
`firebase.json` automatically.

### Execution result

The inventory utility was verified again: its Firestore operations are limited
to document/collection `.get()` calls. Analysis and aggregation use in-memory
data structures; they do not write to Firestore.

The inventory could not be run because no Admin SDK credential is configured:
`GOOGLE_APPLICATION_CREDENTIALS` and `FIREBASE_SERVICE_ACCOUNT` are unset, no
Application Default Credentials file was present in the standard local
locations, and no emulator endpoint is configured. The Firebase CLI is
installed, but its CLI login is not an Admin SDK credential used by this
utility. No Firestore request was made. Without credentials, no competition
could be listed and no suitable existing test competition could be identified.
No test data was created.

```json
{
  "status": "NOT_RUN",
  "projectId": "ai-studio-applet-webapp-72c01",
  "databaseId": "ai-studio-kopiaavoksekreta-4d24d0cc-1fd7-4b98-ba1a-8c6f95c187df",
  "competitionId": null,
  "receiptCount": null,
  "logicalKeyCount": null,
  "duplicateLogicalReadouts": null,
  "orphanKeys": null,
  "missingKeys": null,
  "ownershipInconsistencies": null,
  "reassignmentInconsistencies": null,
  "dataBlockers": null,
  "operationalBlockers": [
    "Admin SDK credentials are unavailable",
    "No existing test competition could be identified without querying Firestore"
  ]
}
```

Null counts mean no data was inspected; they are not zero counts. Therefore,
legacy keyless receipts remain unclassified. The inventory treats a
non-reassigned receipt without a logical key as an expected legacy `WARNING`,
while malformed aliases, duplicate logical identities, and ownership/history
inconsistencies are `BLOCKER` findings; none can be assessed until the
inventory runs.

### Activation readiness

**Not ready for controlled activation.** The next step is to provide
Application Default Credentials or a read-only service account for the
configured project, then identify a suitable existing test competition and
run the single-competition inventory. Review and resolve any `BLOCKER`
findings before considering activation. Firestore data was not modified and
atomic uniqueness remains disabled.

Validation for this continuation:

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite native-config and large-chunk
  warnings remain.

## Phase 5I deleted/discarded readout lifecycle (follow-up to the 2026-12-12 inventory)

### Root cause and existing paths

- The processed-MP removal service removed the result and, for readout-created
  competitors, deleted the competitor and public result. It kept the receipt
  in `readoutReceipts` as `PROCESSED` and did not release a logical key. The
  receipt therefore continued to resolve to the deleted competitor and the
  inventory correctly reported `STALE_CURRENT_COMPETITOR_ID`.
- The unknown-readout "delete" action only removed the row from the device's
  IndexedDB history. Its UI explicitly stated that the server receipt and
  competition were unaffected, leaving an `UNKNOWN` receipt and any reserved
  key active.
- Direct competitor deletion removed the competitor and public result but did
  not update readout receipts. It can now proceed only after active receipts
  have been discarded. The preflight checks receipt ownership; the mutation
  also rejects a competitor that still has readout-backed state.
- Reassignment updates receipt ownership and moves the logical key alias in
  one transaction. Its corrections remain audit history; discarded receipts
  with applied reassignment history are inventory blockers.

### Lifecycle policy implemented

Receipts remain immutable-identity audit documents; intentional removal
transitions their status to `DISCARDED`, preserving `competitorId`,
`currentCompetitorId`, raw card data, and existing audit fields. The operation
adds `discardReason`, `discardedBy`, and `discardedAt`, and records an entry in
`readoutDeletions`. The transition and deletion of the receipt's single
validated logical key happen atomically. Invalid or multiple key aliases fail
closed rather than being silently deleted.

This applies to both synced unlinked UNKNOWN readouts and eligible uncorrected
MP readouts. The UNKNOWN UI now calls the trusted server endpoint before
removing the local-history item. Direct competitor deletion is blocked while
active receipts reference that competitor; discarded receipts no longer block
deletion. A subsequent readout with a new `clientReadoutId` can reserve the
same logical identity after its discarded key has been released. A retry of
the discarded receipt's original ID remains a conflict rather than recreating
the receipt. Autocreate's payload-match lookup also ignores discarded receipts,
so a matching old payload does not trigger an inconsistency response when a
new readout ID is used.

No existing Firestore documents were changed. No readout was discarded,
deleted, backfilled, or recreated, and the atomic-uniqueness feature flag
remains disabled.

### Historical inventory classification

- A `DISCARDED` receipt with valid discard metadata and no logical key is
  **INFO** (`INTENTIONALLY_DISCARDED_RECEIPT`). Its preserved owner reference
  is audit-only: a missing competitor is not a stale-owner finding, and the
  receipt does not count toward logical duplicates or missing-key warnings.
- For compatibility, a legacy `PROCESSED` receipt with a matching,
  well-formed `readoutDeletions` audit (`UNINTENDED_MP_READOUT`) is also treated
  as intentionally discarded. This recognizes the previous deletion behavior
  without changing receipt data. Invalid/multiple deletion audits remain
  blockers.
- A discarded receipt that still has a logical key is a **BLOCKER**
  (`DISCARDED_RECEIPT_HAS_LOGICAL_KEY`), because the key can prevent a later
  legitimate readout.
- Missing/invalid discard metadata or applied reassignment history on a
  discarded receipt is a **BLOCKER**.
- A receipt not marked `DISCARDED` whose current owner is missing remains a
  **BLOCKER** (`STALE_CURRENT_COMPETITOR_ID`). This includes historical
  receipts from before this lifecycle change; they are not silently reclassified
  as intentional discards.
- A logical key pointing to a missing receipt remains a **BLOCKER**.

### Tests and remaining blockers

Added tests for:

- processed-MP discard marking the receipt and releasing its key, followed by
  successful reservation of the same logical identity under a new readout ID;
- UNKNOWN discard releasing its actor-scoped key and idempotent retry;
- autocreate proceeding after a matching historical UNKNOWN receipt was
  intentionally discarded;
- inventory treating an intentionally discarded receipt with a deleted former
  owner as INFO, not as a duplicate or stale-owner blocker;
- inventory blocking a discarded receipt whose logical key was not released;
- competitor deletion predicates ignoring discarded receipts and refusing
  active readout references/readout-backed competitor state.

The user identifies the historical receipt mentioned in the task as an
intentional hardware-test discard. It was not modified. The existing inventory
did not inspect `readoutDeletions`, so its stale-owner blocker is not yet
reclassified. Rerun the updated read-only inventory: a valid matching legacy
deletion audit will classify it as INFO; if no matching audit exists, the
receipt remains a blocker for explicit authorized reconciliation. Atomic
uniqueness remains disabled.

Validation:

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite native-config and large-chunk
  warnings remain.
- `npm test` — passed: **327 passed, 66 skipped**. Skips are emulator-gated
  tests when run without the emulator.
- `npm run test:emulator` — passed: **393 passed, 0 failed, 0 skipped** on the
  Firestore emulator using the dedicated `demo-passersi-logical-readout-key-tests`
  project; Firestore rules suites **4/4 passed**.
- Focused post-change emulator rerun — **14/14** readout deletion and autocreate
  tests passed with the repository's 20-second test timeout.

## Phase 5H.1 live inventory results (2026-12-12)

### Authentication and target

The requested target was explicitly set to project
`ai-studio-applet-webapp-72c01` and Firestore database
`ai-studio-kopiaavoksekreta-4d24d0cc-1fd7-4b98-ba1a-8c6f95c187df`. The
Firebase Admin SDK successfully authenticated with `applicationDefault()`
using the supplied ADC file path. The project and named database were
explicitly selected. A read-only query listed two competition documents:

| Competition ID | Name | Status | Test marker |
| --- | --- | --- | --- |
| `evt-1796295606049-r9vmo6` | Nattråttan Etapp 2 | UPCOMING | None |
| `evt-1797022436721-q5b5u2` | Skinkloppet | UPCOMING | None |

Neither document contains an `isTest`, `test`, or equivalent test-purpose
field. The user selected `evt-1796295606049-r9vmo6` (Nattråttan Etapp 2) as
the test competition. The existing inventory was then run for that competition
only.

### Inventory report

```json
{
  "status": "COMPLETED_READ_ONLY",
  "authentication": "VERIFIED",
  "projectId": "ai-studio-applet-webapp-72c01",
  "databaseId": "ai-studio-kopiaavoksekreta-4d24d0cc-1fd7-4b98-ba1a-8c6f95c187df",
  "competitionId": "evt-1796295606049-r9vmo6",
  "receiptCount": 37,
  "logicalKeyCount": 0,
  "duplicateLogicalReadouts": 0,
  "orphanKeys": 0,
  "missingKeys": 37,
  "legacyKeylessReceiptWarnings": 37,
  "ownershipInconsistencies": 1,
  "reassignmentInconsistencies": 0,
  "findingsBySeverity": {
    "INFO": 0,
    "WARNING": 37,
    "BLOCKER": 1
  },
  "blockerFindings": [
    {
      "severity": "BLOCKER",
      "code": "STALE_CURRENT_COMPETITOR_ID",
      "receiptId": "ro-8db38e89-2e45-455b-9f2a-c1fe91534162",
      "relatedCompetitorId": "cmp_ro_1sh7e6q_1pb2owm",
      "message": "Resolved current owner does not exist in this competition."
    }
  ]
}
```

All 37 receipts have no logical key and were classified by the inventory as
`RECEIPT_WITHOUT_LOGICAL_KEY` warnings, consistent with pre-activation legacy
receipts. There were no reassigned receipts missing a current-owner alias.
The one stale-owner blocker is an additional finding on a receipt that also
has the expected keyless warning; it is not counted as a reassignment-history
inconsistency. No duplicate logical groups, orphan keys, or explicit
reassignment-history/alias inconsistencies were reported.

### Readiness and remaining blockers

**Not ready for controlled activation.** Resolve and verify the stale
`currentCompetitorId` reference, then rerun the inventory and review any
remaining `BLOCKER` findings. Complete production transaction monitoring and
rollout checks before considering activation. The inventory is a best-effort
non-transactional read and should be rerun during a quiet period before
activation. No Firestore documents were changed, no keys were backfilled, and
atomic uniqueness and production ingestion remain unchanged.

## Prior 5H.1 staging-only assessment

### Safety review

The CLI requires `FIREBASE_PROJECT_ID` and an explicit `--competition <id>`
or `--all` scope. It initializes the Admin SDK and the inventory code only
reads documents: the selected competition document (or competition
collection), then `readoutReceipts`, `logicalReadoutKeys`, `competitors`, and
`readoutCorrections` and `readoutDeletions`. No Firestore write, batch, or
transaction operation is used.

The CLI does not independently verify that a project is staging or that its
credentials are read-only; the operator must verify both before invoking it.
The repository's Firebase default is not identified as staging and was not
used. This environment had no explicit staging project, competition ID,
service-account credential, emulator host, or local dotenv configuration.
No credentials or suitable target could therefore be confirmed.

### Inventory report

```json
{
  "status": "NOT_RUN",
  "scope": null,
  "competitionId": null,
  "receiptCount": null,
  "logicalKeyCount": null,
  "duplicateLogicalReadouts": null,
  "orphanKeys": null,
  "missingKeys": null,
  "ownershipInconsistencies": null,
  "reassignmentInconsistencies": null,
  "findings": [
    {
      "severity": "BLOCKER",
      "code": "STAGING_TARGET_AND_READ_ONLY_CREDENTIALS_UNAVAILABLE",
      "message": "No explicitly identified staging project, competition, and verified read-only credentials were available."
    }
  ]
}
```

These `null` values mean no real competition data was read; they are not
zero-count findings. Accordingly, no legacy receipts or data inconsistencies
were classified, and staging readiness is **NOT ASSESSED**. No Firestore data
was read or modified, no keys were backfilled, and atomic uniqueness remains
disabled.

### Readiness and next step

Staging activation remains blocked until an operator supplies and independently
verifies a non-production Firebase project ID, a competition ID in that
project, and read-only credentials. Then run the single-competition inventory,
review and resolve all `BLOCKER` findings, and retain the actual report.

Validation for this execution:

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite native-config and large-chunk
  warnings remain.

## Phase 5H.1 historical inventory rerun (2026-12-13)

The inventory was rerun for Nattråttan Etapp 2
(`evt-1796295606049-r9vmo6`) after the discard-audit recognition change.
Firebase Admin SDK ADC authentication was verified without displaying or
storing the access token. The CLI was invoked with both
`FIREBASE_PROJECT_ID=ai-studio-applet-webapp-72c01` and
`FIRESTORE_DATABASE_ID=ai-studio-kopiaavoksekreta-4d24d0cc-1fd7-4b98-ba1a-8c6f95c187df`
explicitly set. Code inspection confirmed the CLI and inventory analyzer use
Firestore reads only (`get()`); no writes, batches, or transactions are used.

### Results

| Measure | Rerun result | Previous inventory |
| --- | ---: | ---: |
| Receipts | 37 | 37 |
| Logical keys | 0 | 0 |
| Duplicate logical readouts | 0 | 0 |
| Orphan keys | 0 | 0 |
| Keyless legacy receipts reported as warnings | 36 | 37 |
| Intentionally discarded receipts | 1 | Not recognized |
| Ownership inconsistencies / stale owner blockers | 0 | 1 |
| Reassignment inconsistencies | 0 | 0 |

Receipt `ro-8db38e89-2e45-455b-9f2a-c1fe91534162` is now recognized as
`INTENTIONALLY_DISCARDED_RECEIPT` (INFO). Its deletion audit passes the
inventory's validation, so the historical missing competitor reference
`cmp_ro_1sh7e6q_1pb2owm` is retained as audit information and is no longer an
active stale-owner blocker. The other 36 receipts remain keyless legacy
receipts and are reported as WARNING; no logical keys were backfilled.

Severity totals: **INFO 1, WARNING 36, BLOCKER 0**. The report completed as
`BEST_EFFORT_NON_TRANSACTIONAL_READ`. No Firestore data was modified and
`ENABLE_ATOMIC_LOGICAL_READOUT_KEYS` remains disabled.

### Readiness and remaining blockers

The rerun clears the specific data-integrity blocker from the previous report.
There are **no current inventory BLOCKER findings**. This is a **CONDITIONAL
GO for a controlled staging-only activation**, not approval to enable the flag
in production or in an environment whose staging status is unverified.

Before activation, explicitly confirm that the selected project/competition
are the intended controlled test environment; the competition metadata has no
test marker. Also document acceptance of the 36 pre-activation keyless
receipts: because they have no logical-key aliases, uniqueness enforcement
will not retroactively reserve those historical identities. Keep the rollout
limited to staging, monitor reservation/reassignment outcomes, and rerun the
read-only inventory immediately before activation. No production activation
or data repair is authorized by this inventory.

## Phase 5I minimal monitoring and controlled activation readiness

### Structured server monitoring

Added `src/server/logicalReadoutKeyMonitoring.ts`. After the enclosing
Firestore transaction completes, the server writes one JSON event to
`console.info` for each observed atomic-key outcome. Events include:

- `competitionId`
- `clientReadoutId`
- `operation`
- `outcome`
- ISO-8601 `timestamp`
- Optional bounded `reason` code for conflicts
- A process-local `counters` snapshot

Instrumented operations are `ingest_readout`, `ingest_unknown_readout`,
`runnerdb_autocreate`, `readout_reassignment`, and `direct_entry_promotion`.
Reservation counters track `RESERVED`, `ALREADY_EXISTS`, `CONFLICT`, and
`RETRYABLE_ERROR`; `LEGACY_NO_KEY` separately records a compatible legacy
receipt encountered during reassignment or Direct Entry promotion. Conflict
reasons distinguish key/receipt inconsistencies and occupied reassignment
aliases. Outcome logging is deferred until the transaction result is known so
Firestore callback retries do not count uncommitted reservations as
successful. The counters reset when the server process restarts; log
aggregation should be used for durable totals.

The event formatter only emits the identifiers and categorical fields above.
It does not include SI numbers, competitor or user details, `rawHex`, payloads,
credential values, or exception messages.

### Feature flag and rollback

`ENABLE_ATOMIC_LOGICAL_READOUT_KEYS` remains **disabled by default**:
`isAtomicLogicalReadoutKeysEnabled()` returns false when the variable is unset
or anything other than the exact string `true`. This change does not set or
enable it.

To roll back a controlled activation:

1. Set `ENABLE_ATOMIC_LOGICAL_READOUT_KEYS=false` (or remove the variable) in
   the server environment.
2. Restart or redeploy every server instance so the disabled setting is
   active.
3. Confirm logs no longer show atomic-key reservation outcomes, then perform
   the normal readout smoke checks for a known competitor, UNKNOWN receipt,
   autocreate, and reassignment.
4. Confirm receipts and results continue through their existing workflows.

Disabling the flag stops new atomic-key reservation and alias operations; it
does **not** delete or deactivate logical-key documents already created.
Rollback must not manually delete those documents. Existing reads and result
processing remain unchanged.

### Tests and activation readiness

Added unit coverage for structured fields, timestamps, counters, diagnostic
reasons, and default-off flag semantics. The existing emulator ingestion test
also verifies an actual `RESERVED` event after a successful transaction.

**Readiness: CONDITIONAL GO for a limited test-environment activation only.**
The flag is still off. Before enabling it, deploy this monitoring version and
confirm structured logs reach the chosen log sink; agree how the 36 historical
keyless receipts are handled, since they have no aliases and are not
retroactively covered by uniqueness; then rerun the read-only inventory and
retain the rollback operator and smoke-test results. Do not treat this as
production activation approval.

## Phase 5K controlled atomic readout activation test plan

This is a runbook only; no flag, deployment, or Firestore data was changed for
this phase. The operator reports that commit `8f663dc` is deployed and Ready,
that the working tree is clean, and that emulator tests and rules suites pass.
The inventory baseline is 37 receipts, 36 legacy keyless receipts, one
intentional discard, zero duplicates, zero ownership inconsistencies, and zero
blockers.

### Activation checklist

1. Use a **Vercel Preview deployment only** for the test. The flag is
   deployment-wide, not competition-scoped; do not enable it in Production
   merely to make one test competition atomic.
2. Select or provision an isolated test competition in the existing Firebase
   project, with no real participants/results, plus fresh, controlled SI cards.
   The previously inventoried Nattråttan competition has no test marker and
   must not be assumed to be isolated. Capture its read-only inventory baseline.
3. Confirm the Preview deployment runs the intended commit and uses the
   explicitly intended Firebase project and named database. Confirm browser
   API calls stay on that Preview deployment.
4. In Vercel Project Settings → Environment Variables, set
   `ENABLE_ATOMIC_LOGICAL_READOUT_KEYS=true` for **Preview only**. Verify the
   Production value remains unset or `false`. Redeploy the intended Preview
   commit so the new deployment receives the setting. Do not promote it to
   Production.
5. In Vercel Runtime Logs, select that exact Preview deployment and confirm a
   baseline log query works before sending test readouts.
6. Run the test matrix below one case at a time, then inspect Firestore using
   read-only Admin access. Record receipt/key IDs, results, timestamps, and
   matching Vercel events; do not log raw card data.
7. Stop immediately on any unexpected competitor creation, key mismatch,
   missing event, or non-test data change. Apply rollback and preserve logs.

### Test matrix

| Case | Action | Expected result and Firestore state | Expected Runtime Log |
| --- | --- | --- | --- |
| New SI card | Read one fresh assigned test card once through the Preview app. | One active authoritative receipt and one logical key pointing to it; no extra competitor beyond the single intended known-competitor result. | `operation=ingest_readout`, `outcome=RESERVED`. |
| Same-transport duplicate | Read the same logical card data again through the same transport using a new readout ID. Also verify an exact retry with the original ID. | New-ID duplicate does not create another receipt/key or competitor. Exact-ID retry replays idempotently; no extra writes. | New-ID duplicate: `ALREADY_EXISTS`. Exact-ID replay exits before reservation and need not emit a reservation event. |
| USB ↔ Reader BT duplicate | Submit equivalent logical card/punch data through the other transport, with transport-specific raw bytes and a fresh readout ID. | It resolves to the same logical identity; no second active receipt, key, or competitor. Exact raw-payload replay checks remain enforced for same-ID retries. | `ALREADY_EXISTS` for the cross-transport duplicate. |
| Concurrent attempts | Submit the same logical readout concurrently with distinct readout IDs. | Exactly one authoritative receipt and key; no duplicate competitor. The key points to the winning receipt and no orphan key remains. | One `RESERVED`, other attempt `ALREADY_EXISTS` (or a surfaced retryable response if transaction contention exhausts retries); no silent success-shaped failure. |
| Retry after timeout | Cause or simulate a client timeout after submission, then retry with the **same** readout ID and identical payload. Do not deliberately interrupt the Firestore transaction. | One receipt/key at most; retry returns the committed result or safely completes if the first request did not commit. A changed payload under the same ID is rejected. | If the first transaction committed, replay may produce no new reservation event; otherwise expect one `RESERVED`. |
| Discard, then new readout | In the isolated test competition, create and intentionally discard a test readout through the supported discard workflow; then use a new readout ID for the subsequent legitimate readout. | Discarded receipt remains audit-only with no key. Exactly one active receipt and one key for the new readout; no duplicate competitor. Total receipt documents include the retained discarded audit record. | The new reservation logs `RESERVED`; discard itself is not currently a reservation event. |

For each active key, verify the key document's `clientReadoutId` resolves to the
matching receipt and that receipt/key owner and logical fingerprint agree.
Count discarded receipts separately from active receipts. For all cases, verify
no orphan keys and no unplanned competitor documents. Never use any of the 36
legacy keyless readout identities as test identities; choose a fresh SI number,
card data, and payload. The legacy receipts have no aliases and therefore do
not block tests using distinct identities, but uniqueness does not
retroactively cover or protect those historical readouts.

### Runtime Logs checks

In Vercel Runtime Logs, filter to the test Preview deployment and inspect the
structured JSON fields `competitionId`, `clientReadoutId`, `operation`,
`outcome`, and `timestamp`. Check for expected `RESERVED` and `ALREADY_EXISTS`
events and investigate any `CONFLICT` or `RETRYABLE_ERROR`. For reassignment
and promotion tests, inspect `TARGET_ALIAS_OCCUPIED`,
`KEY_RECEIPT_INCONSISTENT`, and `LEGACY_NO_KEY` reason/outcome where applicable.
Confirm event records contain no `rawHex`, SI numbers, credentials, or personal
data. The nested counters are process-local snapshots, not global totals;
aggregate event records in the log view instead.

### Rollback procedure

1. Stop further test readouts and keep all test traffic on the Preview URL.
2. Change the Preview environment variable to `false` or remove it, then create
   a new Preview deployment from the known-good commit. Confirm its deployment
   settings before routing test traffic to it.
3. If Production was ever changed accidentally, set its variable to `false` or
   remove it and redeploy Production; verify every active Production deployment
   now uses the disabled configuration before resuming normal traffic.
4. Smoke-test known-competitor ingestion, UNKNOWN receipt handling, autocreate,
   and reassignment with approved test data. Review Runtime Logs and run the
   read-only inventory.
5. Do not delete logical-key documents as part of rollback. Disabling the flag
   prevents new reservation/alias operations but does not remove existing keys;
   preserve test receipts and discard audit records for authorized review.

### GO / NO GO criteria

**GO for the limited Preview test only** when the Preview environment and
Firebase target are verified, Production remains disabled, the isolated
competition/cards are approved, baseline inventory has no blockers, Runtime
Logs are observable, the rollback operator is present, and all matrix cases
produce the expected atomic state.

**NO GO** if the only available target is Production traffic, the test
competition or fresh card identities are not isolated, any active deployment
has an unknown/inconsistent flag value, logs cannot be inspected, or inventory
shows blockers. A Preview-only pass is not approval for Production activation.

**Recommendation: CONDITIONAL GO for a Preview-only activation test.** The
reported clean inventory and emulator/rules results clear the code/data
preconditions, but activation remains conditional on Vercel Preview access,
log visibility, an isolated test competition, and verification that the
Production flag stays off. No Production activation is recommended by this
plan.
