<script lang="ts">
  import MonitorIcon from '@lucide/svelte/icons/monitor';
  import MoonIcon from '@lucide/svelte/icons/moon';
  import SunIcon from '@lucide/svelte/icons/sun';
  import XIcon from '@lucide/svelte/icons/x';
  import { onMount } from 'svelte';
  import { setApp, type ShellApi } from './app-context.ts';
  import * as Alert from './components/ui/alert/index.ts';
  import { Button } from './components/ui/button/index.ts';
  import Heading from './Heading.svelte';
  import { browserHost, type Host } from './host.ts';
  import { dismiss, explain, problems, report, reportUncaught } from './problems.svelte.ts';
  import type { Route } from './route.ts';
  import { followUrl, hrefOf, router } from './router.svelte.ts';
  import { chooseTheme, followSystemTheme, storedTheme, type Theme } from './theme.ts';

  let { api, appName, routes, host = browserHost }: { api: ShellApi; appName: string; routes: readonly Route[]; host?: Host } = $props();
  // svelte-ignore state_referenced_locally -- the shell is given its API, name and host once
  setApp({ api, appName, host });

  const THEMES: Record<Theme, { next: Theme; label: string; icon: typeof SunIcon }> = {
    system: { next: 'light', label: 'System', icon: MonitorIcon },
    light: { next: 'dark', label: 'Light', icon: SunIcon },
    dark: { next: 'system', label: 'Dark', icon: MoonIcon },
  };
  let theme = $state(storedTheme());
  const ThemeIcon = $derived(THEMES[theme].icon);
  const current = $derived(routes.find((route) => route.path === router.path));

  function nextTheme(): void {
    theme = THEMES[theme].next;
    chooseTheme(theme, host);
  }

  onMount(() => {
    const stops = [reportUncaught(), followUrl(), followSystemTheme(host)];
    return () => stops.forEach((stop) => stop());
  });

  $effect(() => {
    document.title = current === undefined ? appName : `${current.label} · ${appName}`;
  });
</script>

<a href="#main" class="bg-background focus-visible:ring-ring sr-only z-10 rounded-md px-3 py-2 focus-visible:not-sr-only focus-visible:absolute focus-visible:top-2 focus-visible:left-2 focus-visible:ring-2" onclick={(event) => {
  event.preventDefault();
  document.querySelector<HTMLElement>('#main')?.focus();
}}>Skip to content</a>

<div class="bg-background text-foreground flex min-h-dvh flex-col">
  <header class="border-b">
    <div class="mx-auto flex w-full max-w-3xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <span class="font-semibold">{appName}</span>
      <nav aria-label="Main" class="flex flex-1 flex-wrap gap-1">
        {#each routes as route (route.path)}
          <Button href={hrefOf(route.path)} variant={route === current ? 'secondary' : 'ghost'} size="sm" aria-current={route === current ? 'page' : undefined}>
            <route.icon aria-hidden="true" />
            {route.label}
          </Button>
        {/each}
      </nav>
      <Button variant="ghost" size="sm" onclick={nextTheme} aria-label={`Theme: ${THEMES[theme].label}. Change theme.`}>
        <ThemeIcon aria-hidden="true" />
        <span class="max-sm:sr-only">{THEMES[theme].label}</span>
      </Button>
    </div>
  </header>

  <main id="main" tabindex="-1" class="mx-auto w-full max-w-3xl flex-1 px-4 py-6 outline-none">
    <div class="mb-4 grid gap-2 empty:hidden" aria-label="Problems">
      {#each problems as problem (problem.id)}
        <Alert.Root variant="destructive">
          <Alert.Title>That didn’t work</Alert.Title>
          <Alert.Description>{problem.message}</Alert.Description>
          <Alert.Action>
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onclick={() => dismiss(problem.id)}><XIcon aria-hidden="true" /></Button>
          </Alert.Action>
        </Alert.Root>
      {/each}
    </div>

    {#key router.path}
      <svelte:boundary onerror={(error) => report(error)}>
        {#if current === undefined}
          <Heading>Not found</Heading>
          <p class="text-muted-foreground">There is no screen at this address. <a class="underline" href={hrefOf('/')}>Go to the home screen</a>.</p>
        {:else}
          <current.screen />
        {/if}

        {#snippet failed(error, reset)}
          <Heading>This screen stopped working</Heading>
          <p class="text-muted-foreground mb-4">{explain(error)}</p>
          <Button onclick={reset}>Try again</Button>
        {/snippet}
      </svelte:boundary>
    {/key}
  </main>
</div>
