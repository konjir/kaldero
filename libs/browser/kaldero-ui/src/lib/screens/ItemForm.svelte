<script lang="ts">
  import type { SetupItem, SetupKind } from '@konjir/kaldero-core';
  import { Button } from '$ui/components/ui/button/index.ts';
  import { field, label } from '../styles.ts';

  interface Props {
    kind: SetupKind;
    /** The item to change, or null for a new one. */
    item: SetupItem | null;
    busy: boolean;
    save: (item: SetupItem) => Promise<void>;
    cancel: () => void;
  }
  let { kind, item, busy, save, cancel }: Props = $props();

  const pairs = (fields: Readonly<Record<string, string>>): string => Object.entries(fields).map(([name, value]) => `${name}=${value}`).join('\n');
  const fromPairs = (text: string): Record<string, string> => Object.fromEntries(text.split('\n').filter((line) => line.trim() !== '').map((line) => [line.split('=', 1)[0]?.trim() ?? '', line.includes('=') ? line.slice(line.indexOf('=') + 1).trim() : '']));
  const linesOf = (text: string): string[] => text.split('\n').filter((line) => line !== '');

  /** What the fields begin with. The form is made anew for each item. */
  function begin() {
    const empty = { name: item?.name ?? '', text: '---\nname: \ndescription: \n---\n\n', type: 'stdio' as 'stdio' | 'http', command: '', args: '', env: '', url: '', headers: '', description: '', instructions: '' };
    if (item?.kind === 'skill') return { ...empty, text: item.text };
    if (item?.kind === 'agent') return { ...empty, description: item.description, instructions: item.instructions };
    if (item?.kind !== 'mcp-server') return empty;
    const { server } = item;
    return server.type === 'stdio' ? { ...empty, command: server.command, args: server.args.join('\n'), env: pairs(server.env) } : { ...empty, type: server.type, url: server.url, headers: pairs(server.headers) };
  }
  const draft = $state(begin());

  function made(): SetupItem {
    const name = draft.name.trim();
    if (kind === 'skill') return { kind, name, text: draft.text, files: item?.kind === 'skill' ? item.files : {} };
    if (kind === 'agent') return { kind, name, description: draft.description, instructions: draft.instructions };
    return { kind, name, server: draft.type === 'stdio' ? { type: 'stdio', command: draft.command.trim(), args: linesOf(draft.args), env: fromPairs(draft.env) } : { type: 'http', url: draft.url.trim(), headers: fromPairs(draft.headers) } };
  }
</script>

<form class="grid gap-3" onsubmit={(event) => { event.preventDefault(); void save(made()); }}>
  <label class={label}>Name<input class={field} bind:value={draft.name} required readonly={item !== null} placeholder="lower-case-words" /></label>
  {#if kind === 'skill'}
    <label class={label}>SKILL.md<textarea class={[field, 'font-mono']} rows="12" bind:value={draft.text} required></textarea></label>
    {#if item?.kind === 'skill' && Object.keys(item.files).length > 0}<p class="text-muted-foreground text-xs">It keeps its other files: {Object.keys(item.files).join(', ')}</p>{/if}
  {:else if kind === 'agent'}
    <label class={label}>When to use it<input class={field} bind:value={draft.description} required /></label>
    <label class={label}>Instructions<textarea class={field} rows="8" bind:value={draft.instructions} required></textarea></label>
  {:else}
    <label class={label}>
      Where it runs
      <select class={field} bind:value={draft.type}>
        <option value="stdio">On this machine, as a command</option>
        <option value="http">At a web address</option>
      </select>
    </label>
    {#if draft.type === 'stdio'}
      <label class={label}>Command<input class={field} bind:value={draft.command} required placeholder="npx" /></label>
      <label class={label}>Arguments, one a line<textarea class={field} rows="3" bind:value={draft.args}></textarea></label>
      <label class={label}>Variables, as NAME=value<textarea class={field} rows="2" bind:value={draft.env} placeholder={'API_TOKEN=${API_TOKEN}'}></textarea></label>
    {:else}
      <label class={label}>Address<input class={field} bind:value={draft.url} required placeholder="https://example.com/mcp" /></label>
      <label class={label}>Headers, as Name=value<textarea class={field} rows="2" bind:value={draft.headers} placeholder={'Authorization=Bearer ${API_TOKEN}'}></textarea></label>
    {/if}
    <p class="text-muted-foreground text-xs">{'Never type a secret here: this syncs. Write ${NAME}, and each machine fills in its own variable.'}</p>
  {/if}
  <div class="flex gap-2"><Button type="submit" disabled={busy}>Save</Button><Button variant="ghost" onclick={cancel}>Cancel</Button></div>
</form>
