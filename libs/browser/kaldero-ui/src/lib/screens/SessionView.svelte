<script lang="ts">
  import type { Api, HarnessId, HarnessStatus, SessionRun } from '@konjir/kaldero-core';
  import { Heading, report } from '@konjir/ui';
  import { Button } from '$ui/components/ui/button/index.ts';
  import { getApp } from '../app.ts';
  import { badge } from '../styles.ts';
  import RunFields from './RunFields.svelte';

  interface Props {
    harness: HarnessId;
    id: string;
    installed: readonly HarnessStatus[];
    nameOf: (id: HarnessId) => string;
    back: () => void;
    show: (next: { harness: HarnessId; id: string }) => void;
  }
  let { harness, id, installed, nameOf, back, show }: Props = $props();
  const { api } = getApp();

  let session = $state<Awaited<ReturnType<Api['sessions']['get']>> | null>(null);
  let run = $state<SessionRun | null>(null);
  let busy = $state(false);
  let panel = $state<'send' | 'move' | null>(null);

  const mine = $derived(installed.filter((each) => each.id === harness));
  const others = $derived(installed.filter((each) => each.id !== harness));
  const WHO = { person: 'You', agent: 'Agent', tool: 'Tool' } as const;

  async function load(): Promise<void> {
    const runs = await api.sessions.runs();
    run = runs.find((each) => each.harness === harness && each.sessionId === id) ?? null;
    try {
      session = await api.sessions.get({ harness, id });
    } catch (error) {
      // An agent that has just started may not have written anything yet.
      if (run?.running !== true) throw error;
    }
  }

  $effect(() => {
    load().catch(report);
    const timer = setInterval(() => {
      if (!document.hidden) load().catch(() => undefined);
    }, 2_000);
    return () => clearInterval(timer);
  });

  async function act(action: () => Promise<unknown>): Promise<void> {
    busy = true;
    try {
      await action();
      panel = null;
      await load();
    } catch (error) {
      report(error);
    } finally {
      busy = false;
    }
  }
</script>

<Button variant="ghost" size="sm" class="mb-2" onclick={back}>← All sessions</Button>
<Heading>{session?.title ?? 'Starting…'}</Heading>

<div class="mb-4 flex flex-wrap items-center gap-2 text-sm">
  <span class={badge}>{nameOf(harness)}</span>
  {#if session !== null}<span class="text-muted-foreground min-w-0 break-all">{session.folder}</span>{/if}
  {#if run?.running}
    <span class="bg-primary text-primary-foreground rounded px-1.5 py-0.5 text-xs">Working</span>
    <Button variant="outline" size="sm" disabled={busy} onclick={() => act(() => api.sessions.stop({ run: run?.id ?? '' }))}>Stop</Button>
  {:else if run !== null && (run.exitCode ?? 0) !== 0}
    <span class="text-destructive">The last run ended with an error ({run.exitCode}).</span>
  {/if}
</div>

{#if session !== null}
  {#if session.earlier > 0}<p class="text-muted-foreground mb-2 text-sm">{session.earlier} earlier entries are not shown.</p>{/if}
  <ol class="mb-6 grid gap-3" aria-label="Conversation">
    {#each session.entries as entry, index (session.earlier + index)}
      {#if entry.from === 'tool'}
        <li class="text-muted-foreground truncate pl-3 font-mono text-xs" title={entry.files.join('\n')}>{entry.text}</li>
      {:else}
        <li class={['rounded-lg border px-3 py-2', entry.from === 'person' && 'bg-muted']}>
          <span class="text-muted-foreground text-xs font-medium">{WHO[entry.from]}</span>
          <p class="text-sm break-words whitespace-pre-wrap">{entry.text}</p>
        </li>
      {/if}
    {/each}
  </ol>

  <div class="flex flex-wrap gap-2">
    {#if mine.length > 0}<Button variant={panel === 'send' ? 'secondary' : 'default'} aria-expanded={panel === 'send'} disabled={run?.running} onclick={() => (panel = panel === 'send' ? null : 'send')}>Go on</Button>{/if}
    {#if others.length > 0}<Button variant={panel === 'move' ? 'secondary' : 'outline'} aria-expanded={panel === 'move'} onclick={() => (panel = panel === 'move' ? null : 'move')}>Move to another harness</Button>{/if}
  </div>
  {#if panel === 'send'}
    <div class="mt-3 rounded-lg border p-4"><RunFields installed={mine} {busy} action="Send" promptLabel="What next?" run={({ folder: _folder, ...input }) => act(() => api.sessions.sendAs({ ...input, harness, id }))} /></div>
  {:else if panel === 'move'}
    <div class="mt-3 rounded-lg border p-4">
      <p class="text-muted-foreground mb-3 text-sm">The other agent gets a note of what was asked, what was said last and which files changed. This session stays as it is.</p>
      <RunFields
        installed={others}
        {busy}
        optional
        action="Move"
        promptLabel="What next? Leave it empty to carry on."
        run={({ folder: _folder, harness: to, prompt, ...input }) =>
          act(async () => {
            const moved = await api.sessions.handOffAs({ ...input, harness, id, to, ...(prompt === '' ? {} : { next: prompt }) });
            if (moved.sessionId === null) back();
            else show({ harness: to, id: moved.sessionId });
          })}
      />
    </div>
  {/if}

  <p class="text-muted-foreground mt-6 text-sm">To open it in {nameOf(harness)} itself:</p>
  <pre class="bg-muted mt-1 overflow-x-auto rounded p-2 text-xs select-all">{session.openWith}</pre>
{/if}
