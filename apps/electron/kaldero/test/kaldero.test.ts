import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, homeOf, test } from './fixtures.ts';

/** Stands in for Codex: it answers with what it was asked, and then works until it is stopped. */
const STAND_IN = `#!/bin/sh
echo '{"type":"thread.started","thread_id":"01a2d4a9-e932-7f81-9496-d56d07868c1a"}'
mkdir -p "$HOME/.codex/sessions/2027/01/01"
cat > "$HOME/note.txt"
{
  printf '{"type":"session_meta","payload":{"id":"01a2d4a9-e932-7f81-9496-d56d07868c1a","cwd":"%s"}}\\n' "$PWD"
  printf '{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Carry on"}]}}\\n'
} > "$HOME/.codex/sessions/2027/01/01/rollout-2027-01-01T00-00-00-01a2d4a9-e932-7f81-9496-d56d07868c1a.jsonl"
exec sleep 60
`;

test('shows a session from a terminal, moves it to another harness, and stops that one', async ({ launch }, testInfo) => {
  const home = homeOf(testInfo);
  const sessions = join(home, '.claude/projects/p');
  const project = join(home, 'project');
  await Promise.all([sessions, project, join(home, 'bin')].map((folder) => mkdir(folder, { recursive: true })));
  await writeFile(join(home, 'bin/codex'), STAND_IN);
  await chmod(join(home, 'bin/codex'), 0o755);
  const { page } = await launch();
  await expect(page.getByText('No sessions yet.')).toBeVisible();

  // It starts while the window is open, and shows up by itself.
  const rows = [
    { type: 'user', cwd: project, message: { content: 'Say hello' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Hello. What now?' }] } },
  ];
  await writeFile(join(sessions, 'one.jsonl'), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  await page.getByRole('button', { name: /Say hello/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Say hello' })).toBeVisible();
  await expect(page.getByText('Hello. What now?')).toBeVisible();
  await expect(page.getByText('claude --resume one')).toBeVisible();

  await page.getByRole('button', { name: 'Move to another harness' }).click();
  await page.getByLabel('What next?').fill('Say goodbye');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('button', { name: /Carry on/ }).or(page.getByRole('heading', { name: 'Carry on' }))).toBeVisible({ timeout: 15_000 });
  const note = await readFile(join(home, 'note.txt'), 'utf8');
  for (const part of ['Say hello', 'Hello. What now?', 'Say goodbye']) expect(note).toContain(part);

  const listed = page.getByRole('button', { name: /Carry on/ });
  if (await listed.isVisible()) await listed.click();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Stop' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Go on' })).toBeEnabled();
});

test('shares an agent with every harness, and settles what was changed by hand', async ({ launch }, testInfo) => {
  const home = homeOf(testInfo);
  const { page } = await launch();
  await page.getByRole('link', { name: 'Setup' }).click();
  await page.getByRole('button', { name: 'Add an agent' }).click();
  await page.getByLabel('Name').fill('reviewer');
  await page.getByLabel('When to use it').fill('For reviews.');
  await page.getByLabel('Instructions').fill('Look closely.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('4 changes are waiting')).toBeVisible();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('has it')).toHaveCount(4);

  const file = join(home, '.claude/agents/reviewer.md');
  const written = await readFile(file, 'utf8');
  expect(written).toContain('Look closely.');
  await writeFile(file, written.replace('Look closely.', 'Look twice.'));
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Setup' }).click();
  await expect(page.getByText('was changed there')).toBeVisible();
  await page.getByRole('button', { name: 'Keep that one' }).click();
  await expect(page.getByText('3 changes are waiting')).toBeVisible();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('has it')).toHaveCount(4);
  expect(await readFile(join(home, '.codex/agents/reviewer.toml'), 'utf8')).toContain('Look twice.');
});
