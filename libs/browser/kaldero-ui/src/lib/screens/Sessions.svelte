<script lang="ts">
  import type { HarnessId, HarnessStatus, ListedSession, SessionList, SessionRun } from '@konjir/kaldero-core';
  import { data, Heading, report } from '@konjir/ui';
  import { Button } from '$ui/components/ui/button/index.ts';
  import { ago } from '../ago.ts';
  import { getApp } from '../app.ts';
  import { badge, field, label } from '../styles.ts';
  import RunFields from './RunFields.svelte';
  import SessionView from './SessionView.svelte';

  const { api, appName } = getApp();
  const EVERY_MS = 4_000;

  let harnesses = $state<HarnessStatus[] | null>(null);
  let list = $state<SessionList | null>(null);
  let runs = $state<SessionRun[]>([]);
  let filter = $state<HarnessId | ''>('');
  let open = $state<{ harness: HarnessId; id: string } | null>(null);
  let starting = $state(false);
  let busy = $state(false);

  const nameOf = (id: HarnessId): string => harnesses?.find((each) => each.id === id)?.name ?? id;
  const installed = $derived(harnesses?.filter((each) => each.installed) ?? []);
  /** Runs whose session isn't in the list yet, or never came to be: a failure shows nowhere else. */
  const loose = $derived(runs.filter((run) => (run.running || (run.exitCode ?? 0) !== 0) && !list?.sessions.some((each) => each.harness === run.harness && each.id === run.sessionId)).slice(0, 5));

  async function load(): Promise<void> {
    const [found, started] = await Promise.all([api.sessions.list(filter === '' ? {} : { harness: filter }), api.sessions.runs()]);
    list = found;
    runs = started;
  }

  $effect(() => {
    void data.version;
    api.sessions.harnesses().then((found) => (harnesses = found), report);
  });

  $effect(() => {
    void data.version;
    void filter;
    load().catch(report);
    // Harnesses write their sessions without telling anyone, so the list looks again while it is being looked at.
    const timer = setInterval(() => {
      if (!document.hidden && open === null) load().catch(() => undefined);
    }, EVERY_MS);
    return () => clearInterval(timer);
  });

  async function start(input: { harness: HarnessId; folder: string; prompt: string; permission: 'read' | 'edit' | 'full'; model?: string }): Promise<void> {
    busy = true;
    try {
      const run = await api.sessions.startAs(input);
      starting = false;
      if (run.sessionId !== null) open = { harness: run.harness, id: run.sessionId };
      await load();
    } catch (error) {
      report(error);
    } finally {
      busy = false;
    }
  }

  const show = (session: ListedSession): void => {
    open = { harness: session.harness, id: session.id };
  };
  async function printed(run: SessionRun): Promise<void> {
    output = { run: run.id, text: await api.sessions.output({ run: run.id }) };
  }
  let output = $state<{ run: string; text: string } | null>(null);
</script>

{#if open !== null}
  {#key `${open.harness} ${open.id}`}
    <SessionView harness={open.harness} id={open.id} {installed} {nameOf} back={() => { open = null; load().catch(report); }} show={(next) => (open = next)} />
  {/key}
{:else}
  <Heading>Sessions</Heading>

  {#if harnesses !== null && harnesses.length === 0}
    <p class="text-muted-foreground">A web page can’t see the agents on your machine. Open {appName} on the desktop, in VS Code or from the command line.</p>
  {:else if harnesses !== null}
    <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
      <label class={label}>
        Harness
        <select class={field} bind:value={filter}>
          <option value="">All</option>
          {#each harnesses as each (each.id)}<option value={each.id}>{each.name}</option>{/each}
        </select>
      </label>
      {#if installed.length > 0}<Button onclick={() => (starting = !starting)} aria-expanded={starting}>New session</Button>{/if}
    </div>

    {#if installed.length === 0}<p class="text-muted-foreground mb-4">No harness was found on this machine. Past sessions are still shown.</p>{/if}
    {#if starting}
      <div class="mb-6 rounded-lg border p-4"><RunFields {installed} {busy} withFolder folder={list?.sessions[0]?.folder ?? ''} action="Start" run={start} /></div>
    {/if}

    {#each list?.problems ?? [] as problem (problem.harness)}<p class="text-destructive mb-2 text-sm">{problem.message}</p>{/each}

    {#if loose.length > 0}
      <ul class="mb-4 grid gap-2" aria-label="Runs">
        {#each loose as run (run.id)}
          <li class="rounded-lg border px-3 py-2 text-sm">
            <div class="flex items-center gap-2">
              <span class={badge}>{nameOf(run.harness)}</span>
              <span class="min-w-0 flex-1 truncate">{run.running ? 'Starting…' : `Ended with an error (${run.exitCode})`} in {run.folder}</span>
              <Button variant="ghost" size="sm" onclick={() => printed(run).catch(report)}>Output</Button>
            </div>
            {#if output?.run === run.id}<pre class="bg-muted mt-2 max-h-64 overflow-auto rounded p-2 text-xs whitespace-pre-wrap">{output.text === '' ? 'It printed nothing.' : output.text}</pre>{/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if list !== null && list.sessions.length === 0}<p class="text-muted-foreground">No sessions yet. One started in a terminal shows up here too.</p>{/if}
    <ul class="grid gap-2" aria-label="Sessions">
      {#each list?.sessions ?? [] as session (`${session.harness} ${session.id}`)}
        <li>
          <button class="hover:bg-muted/50 focus-visible:ring-ring/50 grid w-full gap-1 rounded-lg border px-3 py-2 text-left outline-none focus-visible:ring-3" onclick={() => show(session)}>
            <span class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate font-medium">{session.title}</span>
              {#if session.run !== null}<span class="bg-primary text-primary-foreground shrink-0 rounded px-1.5 py-0.5 text-xs">Working</span>{/if}
              <span class={badge}>{nameOf(session.harness)}</span>
            </span>
            <span class="text-muted-foreground flex gap-2 text-xs">
              <span class="min-w-0 flex-1 truncate">{session.folder}</span>
              <span class="shrink-0">{ago(session.updatedAt)}</span>
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
{/if}
