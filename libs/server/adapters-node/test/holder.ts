// A process of its own that holds the folder it is given and answers with its process ID. The
// test of a holder that dies starts it, and kills it.
import { socketSharing } from '../src/index.ts';

const sharing = socketSharing(process.argv[2]!);
await sharing.join(() => async (request) => ({ by: process.pid, request }));
process.send?.('holding');
