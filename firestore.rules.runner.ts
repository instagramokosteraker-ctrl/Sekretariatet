import {
  runCompetitorDeletionRulesSuite,
  runFirestoreRulesDirtyDozenSuite,
  runLogicalReadoutKeyRulesSuite,
  runPublicProjectionRulesSuite,
} from './firestore.rules.test';

const suites = [
  ['Core Firestore rules', runFirestoreRulesDirtyDozenSuite],
  ['Competitor deletion rules', runCompetitorDeletionRulesSuite],
  ['Public projection rules', runPublicProjectionRulesSuite],
  ['Logical readout key rules', runLogicalReadoutKeyRulesSuite],
] as const;

async function runRulesSuites(): Promise<void> {
  let failures = 0;
  for (const [name, run] of suites) {
    try {
      await run();
      console.log(`PASS ${name}`);
    } catch (error) {
      failures += 1;
      console.error(
        `FAIL ${name}`,
        error instanceof Error ? error.stack : error
      );
    }
  }
  if (failures > 0) {
    process.exitCode = 1;
  }
}

void runRulesSuites();
