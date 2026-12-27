<script lang="ts">
  import type { StorageStatus } from '@starter/client-api';
  import { getApp } from '../app-context.ts';
  import * as Alert from '../components/ui/alert/index.ts';
  import { Button } from '../components/ui/button/index.ts';
  import * as Card from '../components/ui/card/index.ts';
  import { data, dataChanged } from '../data.svelte.ts';
  import { exportFileName, formatBytes } from '../format.ts';
  import Heading from '../Heading.svelte';
  import { report } from '../problems.svelte.ts';

  const { api, appName } = getApp();

  let status = $state<StorageStatus | null>(null);
  let busy = $state(false);
  let notice = $state('');
  let fileInput: HTMLInputElement;

  $effect(() => {
    void data.version;
    api.storage.status().then((loaded) => (status = loaded), report);
  });

  /** Runs one action at a time, tells the person how it went, and shows the storage as it now is. */
  async function run(action: () => Promise<string>): Promise<void> {
    busy = true;
    notice = '';
    try {
      notice = await action();
      status = await api.storage.status();
    } catch (error) {
      report(error);
    } finally {
      busy = false;
    }
  }

  const keep = (): Promise<void> =>
    run(async () => ((await api.storage.persist()) ? 'This data will now be kept until you remove it.' : 'The browser did not agree to keep this data. It usually does once the app is installed or used often.'));

  const exportData = (): Promise<void> =>
    run(async () => {
      const bytes = await api.storage.exportData();
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = exportFileName(appName, new Date());
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return 'Exported everything to one file.';
    });

  const importData = (): Promise<void> =>
    run(async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file === undefined) return '';
      const result = await api.storage.importData(new Uint8Array(await file.arrayBuffer()));
      dataChanged();
      if (result.switchedSpace) return 'Imported. The file held another space, and this device now shows it.';
      return result.changes === 0 && result.blobs === 0 ? 'Everything in that file was already here.' : 'Imported.';
    });
</script>

<Heading>Settings</Heading>

<div class="grid gap-6">
  {#if status !== null && !status.writable}
    <Alert.Root>
      <Alert.Title>This data can only be read</Alert.Title>
      <Alert.Description>It was written by a newer version of {appName}. Update the app to make changes. You can still export.</Alert.Description>
    </Alert.Root>
  {/if}

  <Card.Root>
    <Card.Header>
      <Card.Title><h2>Storage</h2></Card.Title>
      <Card.Description>Your data is kept on this device.</Card.Description>
    </Card.Header>
    <Card.Content>
      {#if status === null}
        <p class="text-muted-foreground">Loading…</p>
      {:else}
        <dl class="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-[max-content_1fr]">
          <dt class="text-muted-foreground">Kept until you remove it</dt>
          <dd data-testid="persistent">{status.persistent ? 'Yes' : 'Not promised. The browser may clear it if the device runs short of space.'}</dd>
          <dt class="text-muted-foreground">Used</dt>
          <dd>{formatBytes(status.usedBytes)}</dd>
          <dt class="text-muted-foreground">Available</dt>
          <dd>{formatBytes(status.availableBytes)}</dd>
          <dt class="text-muted-foreground">Space</dt>
          <dd class="font-mono text-xs break-all" data-testid="space-id">{status.spaceId}</dd>
          <dt class="text-muted-foreground">This device</dt>
          <dd class="font-mono text-xs break-all" data-testid="device-id">{status.deviceId}</dd>
        </dl>
      {/if}
    </Card.Content>
    {#if status !== null && !status.persistent}
      <Card.Footer>
        <Button variant="outline" disabled={busy} onclick={keep}>Ask to keep this data</Button>
      </Card.Footer>
    {/if}
  </Card.Root>

  <Card.Root>
    <Card.Header>
      <Card.Title><h2>Export and import</h2></Card.Title>
      <Card.Description>An export is one file with everything in it. Importing a file adds what it holds to this device.</Card.Description>
    </Card.Header>
    <Card.Footer class="flex flex-wrap gap-3">
      <Button disabled={busy} onclick={exportData}>Export</Button>
      <Button variant="outline" disabled={busy} onclick={() => fileInput.click()}>Import…</Button>
      <input bind:this={fileInput} type="file" class="hidden" tabindex="-1" aria-label="File to import" onchange={importData} />
    </Card.Footer>
  </Card.Root>

  <p class="min-h-5 text-sm" role="status" aria-live="polite">{notice}</p>
</div>
