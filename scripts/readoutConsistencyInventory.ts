import 'dotenv/config';
import {
  applicationDefault,
  cert,
  deleteApp,
  initializeApp,
} from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { inventoryReadoutConsistency } from '../src/server/readoutConsistencyInventory';

const USAGE = [
  'Usage:',
  '  npm run inventory:readouts -- --competition <competitionId>',
  '  npm run inventory:readouts -- --all',
  '',
  'Set FIREBASE_PROJECT_ID and either GOOGLE_APPLICATION_CREDENTIALS,',
  'FIREBASE_SERVICE_ACCOUNT, or FIRESTORE_EMULATOR_HOST.',
].join('\n');

function parseScope(args: string[]): {
  help: boolean;
  competitionId?: string;
} {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    return { help: true };
  }
  if (args.length === 1 && args[0] === '--all') {
    return { help: false };
  }
  if (
    args.length === 2 &&
    args[0] === '--competition' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(args[1])
  ) {
    return { help: false, competitionId: args[1] };
  }
  throw new Error('Specify exactly one inventory scope.');
}

async function main(): Promise<void> {
  const scope = parseScope(process.argv.slice(2));
  if (scope.help) {
    console.log(USAGE);
    return;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID is required; no default project is used.');
  }

  const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;
  const credential = serviceAccount
    ? cert(JSON.parse(serviceAccount))
    : process.env.FIRESTORE_EMULATOR_HOST
      ? undefined
      : applicationDefault();
  const app = initializeApp(
    {
      projectId,
      ...(credential ? { credential } : {}),
    },
    'readout-consistency-inventory'
  );
  try {
    const firestore = getFirestore(
      app,
      process.env.FIRESTORE_DATABASE_ID || '(default)'
    );
    const report = await inventoryReadoutConsistency(
      firestore,
      scope.competitionId
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await deleteApp(app);
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Readout inventory failed.'
  );
  console.error(USAGE);
  process.exitCode = 1;
});
