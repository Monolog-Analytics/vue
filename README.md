# @monolog/vue

Vue 3 plugin for Monolog analytics with optional global autotracking.

## Install

```bash
npm install @monolog/vue
# or
pnpm add @monolog/vue
```

**Using Nuxt 3?** Use the [@monolog/nuxt](https://www.npmjs.com/package/@monolog/nuxt) module and configure options in `nuxt.config` (e.g. `modules: ['@monolog/nuxt'], monolog: { writeKey: '...', autoTrack: true }`).

## Usage

**1. Plugin (with optional Vue Router and global autotracking):**

```ts
// main.ts
import { createApp } from 'vue'
import { createRouter } from 'vue-router'
import MonologVue from '@monolog/vue'
import App from './App.vue'

const app = createApp(App)
const router = createRouter({ /* ... */ })
app.use(MonologVue, {
  writeKey: 'YOUR_WRITE_KEY',
  host: 'https://app.monolog.io',
  router,           // optional: auto page_view on route change
  autoTrack: true,  // optional: global autotracking (see below)
})
app.use(router)
app.mount('#app')
```

**2. Autotracking (when `autoTrack: true` or `autoTrack: { ... }`):**

When enabled, the plugin can automatically track:

| Event            | Option          | Description |
|------------------|-----------------|-------------|
| `page_view`      | `pageView`      | Initial load (if no `router`). With SPA: also on `history.pushState` / `replaceState` / `popstate`. |
| `button_click`   | `buttonClick`   | Clicks on `<button>` (or inside a button). One event per click via `closest('button')`. |
| `link_click`     | `linkClick`     | Clicks on `<a>` or `role="link"`. Includes `href`, `text`, `is_external`. |
| `form_submit`    | `formSubmit`    | Form `submit` with `form_id`, `form_name`, `form_action`. |
| `input_change`   | `inputChange`   | `change`/`input` on `input`, `select`, `textarea` (debounced). `input_name`, `input_type`. |
| `file_download`  | `fileDownload`  | Clicks on links to `.pdf`, `.zip`, `.doc`, `.docx`, `.xls`, `.xlsx`, `.csv`. |
| `outbound_click` | `outboundClick` | Clicks on links to another origin (for attribution). |
| `scroll_depth`   | `scrollDepth`   | When user scrolls to 25%, 50%, 75%, 90% (configurable). |
| `page_engaged`   | `pageEngaged`   | After 30s on page (configurable). |

**Context on every auto event:** `page_url`, `page_title`, `device_type`, `screen_width`, `referrer` (domain). For clicks/inputs: `element_selector` and `element_index` when available.

**Granular options:**

```ts
app.use(MonologVue, {
  writeKey: 'YOUR_WRITE_KEY',
  autoTrack: {
    pageView: true,
    formSubmit: true,
    buttonClick: true,
    linkClick: true,
    inputChange: true,
    fileDownload: true,
    outboundClick: true,
    scrollDepth: true,        // or [25, 50, 75, 90]
    pageEngaged: true,       // or 30 (seconds)
  },
})
```

**Custom events via attributes:**

- **`data-track="event_name"`** – Use this event name and merge other `data-*` attributes as properties.  
  Example: `<button data-track="upgrade_click" data-plan="pro">` → `{ event: 'upgrade_click', plan: 'pro', ...context }`.

- **`data-no-track`** – Do not auto-track this element (or any child). Use on noisy or internal UI.

**3. In components (manual tracking):**

```vue
<script setup>
import { useMonolog } from '@monolog/vue'
const { track, page } = useMonolog()
</script>
<template>
  <button @click="track('cta_click', { id: 'pricing' })">View pricing</button>
</template>
```
