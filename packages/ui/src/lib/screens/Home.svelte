<script lang="ts">
  import { getApp } from '../app-context.ts';
  import Heading from '../Heading.svelte';

  const { appName } = getApp();
</script>

<Heading>Home</Heading>
<p class="text-muted-foreground">Nothing here yet. This is where {appName} begins.</p>
