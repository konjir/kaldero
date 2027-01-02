import { harnessContract, machineNotesContract, programsContract } from '@konjir/kaldero-contracts';
import type { Command } from '@konjir/kaldero-core';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeCode, codex, copilot, fileNotes, opencode, processPrograms } from '../src/index.ts';
import { emptyFolder, worldOf } from './worlds.ts';

const runner = { describe, it, expect };

for (const make of [claudeCode, codex, copilot, opencode]) describe(make.name, () => harnessContract(() => worldOf(make), runner));

machineNotesContract(async () => fileNotes(join(await emptyFolder(), 'not-made-yet')), runner);

programsContract(async () => {
  const folder = await emptyFolder();
  const node = (script: string, input: string, ...args: string[]): Command => ({ program: process.execPath, args: ['-e', script, ...args], input, folder, env: {} });
  return {
    programs: () => processPrograms(join(folder, 'runs'), () => Promise.resolve(process.env)),
    repeats: (input, exitCode) => node('process.stdin.on("data", (each) => process.stdout.write(each)).on("end", () => { process.stdout.write(process.env.SAID ?? ""); process.exitCode = Number(process.argv[1]); })', input, String(exitCode)),
    // It starts another that waits too, and both must go.
    waits: () => node('require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]); console.log("ready"); setInterval(() => {}, 1000)', ''),
  };
}, runner);
