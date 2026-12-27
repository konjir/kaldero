// The local Nx plugin. Nx loads this file from its path in nx.json and runs it with Node's own
// type stripping, so it must stay erasable TypeScript: no enums, no namespaces, and relative
// imports written with their .ts extension.
export { createNodes } from './infer-tasks.ts';
