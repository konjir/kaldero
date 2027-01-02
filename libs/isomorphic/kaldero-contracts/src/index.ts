// Behavior suites for the app's own ports. Any adapter must pass its suite.
export { harnessContract, type HarnessWorld } from './harness.ts';
export { machineNotesContract } from './machine-notes.ts';
export { programsContract, type ProgramsWorld } from './programs.ts';
export type { Expectation, Factory, TestApi } from './test-api.ts';
