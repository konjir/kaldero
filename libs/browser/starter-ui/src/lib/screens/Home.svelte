<script lang="ts">
  import { Heading } from '@starter/ui';
  import { getApp } from '../app.ts';

  const { appName } = getApp();
</script>

<Heading>Home</Heading>
<p class="text-muted-foreground">Nothing here yet. This is where {appName} begins.</p>
