<script lang="ts">
  import type { HarnessId, HarnessStatus, ListedItem, PlanStep, SetupItem, SetupKind, SetupStatus } from '@konjir/kaldero-core';
  import { data, Heading, report } from '@konjir/ui';
  import { Button } from '$ui/components/ui/button/index.ts';
  import { getApp } from '../app.ts';
  import { badge } from '../styles.ts';
  import ItemForm from './ItemForm.svelte';

  const { api } = getApp();
  const KINDS: Record<SetupKind, string> = { skill: 'Skill', 'mcp-server': 'MCP server', agent: 'Agent' };
  const WAITING = ['add', 'update', 'remove'];
  const SAYS: Record<PlanStep['standing'], string> = { same: 'has it', add: 'will get it', update: 'will be updated', remove: 'will lose it', changed: 'was changed there', unsupported: 'can’t have it', theirs: 'only there' };

  let harnesses = $state<HarnessStatus[]>([]);
  let items = $state<ListedItem[] | null>(null);
  let status = $state<SetupStatus>({ steps: [], problems: [] });
  let busy = $state(false);
  /** What is being written: a kind for a new item, or an item to change. */
  let editing = $state<{ kind: SetupKind; item: SetupItem | null } | null>(null);

  const nameOf = (id: HarnessId): string => harnesses.find((each) => each.id === id)?.name ?? id;
  const waiting = $derived(status.steps.filter((step) => WAITING.includes(step.standing)));
  /** Removed here, and still to be removed from a harness. */
  const leaving = $derived(waiting.filter((step) => step.standing === 'remove' && !items?.some((each) => each.id === step.id)));
  const theirs = $derived(status.steps.filter((step) => step.standing === 'theirs'));

  async function load(): Promise<void> {
    [harnesses, items, status] = await Promise.all([api.sessions.harnesses(), api.setup.list(), api.setup.status()]);
  }
  $effect(() => {
    void data.version;
    load().catch(report);
  });

  async function change(action: () => Promise<unknown>): Promise<boolean> {
    busy = true;
    try {
      await action();
      await load();
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      busy = false;
    }
  }
  const at = (step: PlanStep) => ({ harness: step.harness, kind: step.kind, name: step.name });

  function toggle({ item, off }: ListedItem, id: HarnessId): Promise<boolean> {
    return change(() => api.setup.save({ item: $state.snapshot(item) as SetupItem, off: off.includes(id) ? off.filter((each) => each !== id) : [...off, id] }));
  }
  async function save(item: SetupItem): Promise<void> {
    if (await change(() => api.setup.save({ item }))) editing = null;
  }
</script>

<Heading>Setup</Heading>
<p class="text-muted-foreground mb-4 text-sm">Write a skill, an MCP server or an agent once. Every harness gets it, in the form it expects.</p>

<div class="mb-4 flex flex-wrap gap-2">
  {#each Object.entries(KINDS) as [kind, name] (kind)}<Button variant="outline" size="sm" onclick={() => (editing = { kind: kind as SetupKind, item: null })}>Add {name === 'Skill' ? 'a skill' : `an ${name === 'Agent' ? 'agent' : name}`}</Button>{/each}
</div>

{#if editing !== null}
  {#key editing}<div class="mb-6 rounded-lg border p-4"><ItemForm kind={editing.kind} item={editing.item} {busy} {save} cancel={() => (editing = null)} /></div>{/key}
{/if}

{#if waiting.length > 0}
  <div class="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2">
    <span class="text-sm">{waiting.length === 1 ? '1 change is' : `${waiting.length} changes are`} waiting to be written to your harnesses.{#if leaving.length > 0}&nbsp;To be removed: {[...new Set(leaving.map((step) => step.name))].join(', ')}.{/if}</span>
    <Button size="sm" disabled={busy} onclick={() => change(async () => { const { problems } = await api.setup.apply(); for (const problem of problems) report(Object.assign(new Error(`${nameOf(problem.harness)}: ${problem.message}`), { code: 'setup' })); })}>Apply</Button>
  </div>
{/if}
{#each status.problems as problem (`${problem.harness} ${problem.message}`)}<p class="text-destructive mb-2 text-sm">{problem.message}</p>{/each}

{#if items !== null && items.length === 0}<p class="text-muted-foreground">Nothing is shared yet.</p>{/if}
<ul class="grid gap-3" aria-label="Shared setup">
  {#each items ?? [] as listed (listed.id)}
    <li class="grid gap-2 rounded-lg border px-3 py-2">
      <div class="flex flex-wrap items-center gap-2">
        <span class="min-w-0 flex-1 font-medium break-all">{listed.item.name}</span>
        <span class={badge}>{KINDS[listed.item.kind]}</span>
        <Button variant="ghost" size="sm" disabled={busy} aria-label={`Edit ${listed.item.name}`} onclick={() => (editing = { kind: listed.item.kind, item: $state.snapshot(listed.item) as SetupItem })}>Edit</Button>
        <Button variant="ghost" size="sm" disabled={busy} aria-label={`Remove ${listed.item.name}`} onclick={() => change(() => api.setup.remove({ kind: listed.item.kind, name: listed.item.name }))}>Remove</Button>
      </div>
      {#if listed.variables.length > 0}<p class="text-muted-foreground text-xs">Each machine needs: {listed.variables.join(', ')}</p>{/if}
      <ul class="grid gap-1 text-sm">
        {#each harnesses.map((one) => ({ ...one, step: status.steps.find((step) => step.harness === one.id && step.id === listed.id) })) as { step, ...each } (each.id)}
          <li class="flex flex-wrap items-center gap-2">
            <label class="flex items-center gap-2"><input type="checkbox" checked={!listed.off.includes(each.id)} disabled={busy} onchange={() => toggle(listed, each.id)} />{each.name}</label>
            <span class="text-muted-foreground text-xs">{listed.off.includes(each.id) ? (step?.standing === 'remove' ? SAYS.remove : 'off') : step === undefined ? '' : SAYS[step.standing]}{step?.why ? `. ${step.why}` : ''}</span>
            {#if step?.standing === 'changed'}
              <Button variant="outline" size="sm" disabled={busy} onclick={() => change(() => api.setup.replace(at(step)))}>Replace it</Button>
              <Button variant="outline" size="sm" disabled={busy} onclick={() => change(() => api.setup.keep(at(step)))}>Keep that one</Button>
            {/if}
          </li>
        {/each}
      </ul>
    </li>
  {/each}
</ul>

{#if theirs.length > 0}
  <h2 class="mt-8 mb-2 text-lg font-semibold">Only in one harness</h2>
  <p class="text-muted-foreground mb-3 text-sm">Kaldero leaves these alone. Share one, and every harness gets it.</p>
  <ul class="grid gap-2" aria-label="Only in one harness">
    {#each theirs as step (`${step.harness} ${step.id}`)}
      <li class="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
        <span class="min-w-0 flex-1"><span class="font-medium break-all">{step.name}</span>{#if step.why !== null}<br /><span class="text-muted-foreground text-xs">{step.why}</span>{/if}</span>
        <span class={badge}>{KINDS[step.kind]}</span>
        <span class={badge}>{nameOf(step.harness)}</span>
        <Button variant="outline" size="sm" disabled={busy} aria-label={`Share ${step.name}`} onclick={() => change(() => api.setup.keep(at(step)))}>Share</Button>
      </li>
    {/each}
  </ul>
{/if}
