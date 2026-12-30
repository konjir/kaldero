/**
 * What this app is called, in one place. Every shell reads it: the page title, the installed
 * app's name, the desktop window and the package that electron-builder makes. It is set
 * when the app is made. This file imports nothing, so that build configs can read it too.
 */
export const appInfo = {
  /** As people see it. */
  name: 'Starter',
  /** One line, for the places an installed app is described. */
  description: 'A local-first app.',
  /** Reverse-DNS. Identifies the desktop app to the operating system, and must never change once released. */
  id: 'com.example.starter',
} as const;
