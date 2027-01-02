<script lang="ts">
  import type { HarnessId, HarnessStatus } from '@konjir/kaldero-core';
  import { Button } from '$ui/components/ui/button/index.ts';
  import { untrack } from 'svelte';
  import { field, label } from '../styles.ts';

  type Permission = 'read' | 'edit' | 'full';
  interface Input {
    harness: HarnessId;
    folder: string;
    prompt: string;
    permission: Permission;
    model?: string;
  }
  interface Props {
    /** The harnesses to choose from. With one, there is nothing to choose. */
    installed: readonly HarnessStatus[];
    busy: boolean;
    action: string;
    run: (input: Input) => Promise<void>;
    withFolder?: boolean;
    folder?: string;
    promptLabel?: string;
    /** When the prompt may be left out. */
    optional?: boolean;
  }
  let { installed, busy, action, run, withFolder = false, folder: first = '', promptLabel = 'What should it do?', optional = false }: Props = $props();

  // Where the form begins. What is typed after that is the person's, whatever the props turn into.
  let harness = $state(untrack(() => installed[0]?.id));
  let folder = $state(untrack(() => first));
  let prompt = $state('');
  let permission = $state<Permission>('read');
  let model = $state('');

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (harness === undefined) return;
    await run({ harness, folder: folder.trim(), prompt: prompt.trim(), permission, ...(model.trim() === '' ? {} : { model: model.trim() }) });
    prompt = '';
  }
</script>

<form class="grid gap-3" onsubmit={submit}>
  {#if withFolder}
    <label class={label}>Folder<input class={field} bind:value={folder} required placeholder="/Users/me/project" /></label>
  {/if}
  <label class={label}>{promptLabel}<textarea class={field} rows="3" bind:value={prompt} required={!optional}></textarea></label>
  <div class="flex flex-wrap items-end gap-3">
    {#if installed.length > 1}
      <label class={label}>
        Harness
        <select class={field} bind:value={harness}>
          {#each installed as each (each.id)}<option value={each.id}>{each.name}</option>{/each}
        </select>
      </label>
    {/if}
    <label class={label}>
      It may
      <select class={field} bind:value={permission}>
        <option value="read">Only look</option>
        <option value="edit">Edit files in the folder</option>
        <option value="full">Do anything, without asking</option>
      </select>
    </label>
    <label class={label}>Model<input class={field} bind:value={model} placeholder="The harness’s own" /></label>
    <Button type="submit" disabled={busy}>{action}</Button>
  </div>
</form>
