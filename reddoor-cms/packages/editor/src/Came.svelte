<script lang="ts">
  import type { ListedPerson } from "@reddoorla/cms-core";
  import { cameBy, called, roleWord } from "./people.ts";
  import type { Known } from "./people.svelte.ts";

  // Who came in by an invite of somebody whose passkeys were taken away, or who was removed. Rule 12
  // of docs/tasks/19-people-screen.md.
  let { by, people, me }: { by: Known[]; people: ListedPerson[]; me: string } = $props();
  const ids = $derived(by.map(({ id }) => id));
  const came = $derived(cameBy(ids, people, me));
  const names = $derived(by.map(({ name }) => name).join(", "));
</script>

{#if came.length === 0}
  <p>Nobody else here came in by an invite from {names}.</p>
{:else}
  <p>
    These came in by an invite from {names}. Look at each of these. If you don't know somebody,
    remove them.
  </p>
  <ul>
    {#each came as one (one.id)}
      <li>
        <div class="name">
          <a href="/cms/people/{one.id}">{called(one)}</a>
          {#if one.name}<span class="address">{one.email}</span>{/if}
        </div>
        <span>{roleWord(one.role)}</span>
      </li>
    {/each}
  </ul>
{/if}
