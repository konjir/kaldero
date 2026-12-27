<script lang="ts">
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
  let heading: HTMLHeadingElement;

  // A new screen starts at its heading, for people who use a keyboard or a screen reader.
  $effect(() => heading.focus({ preventScroll: true }));
</script>

<h1 bind:this={heading} tabindex="-1" class="mb-4 text-2xl font-semibold tracking-tight outline-none">
  {@render children()}
</h1>
