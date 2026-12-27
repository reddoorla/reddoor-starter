<script lang="ts">
  import { app, setSearch } from "./app.svelte.ts";
  import Facts from "./Facts.svelte";
  import { Load } from "./load.svelte.ts";
  import { counted, grouped, lastSeen, readList, type List } from "./pages.ts";
  import { Q_MAX, readSearch, writeSearch } from "./search.ts";
  import Trouble from "./Trouble.svelte";

  const PAUSE = 250;

  // The address holds what is asked for. `text` is what is in the field, a moment ahead of it.
  const search = $derived(readSearch(app.search));
  let text = $state("");
  let sent: string | undefined;
  let pause: ReturnType<typeof setTimeout> | undefined;
  let field: HTMLInputElement;

  // When something other than the field changed the address, the field follows it.
  $effect.pre(() => {
    if (search.q === sent) return;
    text = sent = search.q;
  });
  // A search still to be sent must not write on the address of the next screen.
  $effect(() => () => clearTimeout(pause));

  function send(archived = search.archived): void {
    const query = writeSearch({ q: text, archived });
    sent = readSearch(query).q;
    setSearch(query);
  }
  function type(): void {
    clearTimeout(pause);
    pause = setTimeout(send, PAUSE);
  }
  function clear(): void {
    text = "";
    send();
    field.focus();
  }

  const load = new Load<List>((signal) => readList(search, signal), {
    loading: "Loading pages…",
    missing: "",
    done: counted,
  });
  // Before the screen is drawn: Back may come from another list, with this screen still here.
  $effect.pre(() => {
    const seen = lastSeen(search);
    if (seen !== undefined) void load.show({ kind: "ok", value: seen });
  });
  const list = $derived(load.answer?.kind === "ok" ? load.answer.value : undefined);
</script>

<svelte:head><title>Pages · Reddoor CMS</title></svelte:head>

<!-- "Review and publish", with the count of changed pages, and "New page" go beside the heading. -->
<h1 tabindex="-1">Pages</h1>

<form
  role="search"
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
>
  <label for="q">Search by title or text</label>
  <div class="field">
    <input
      id="q"
      type="search"
      autocomplete="off"
      maxlength={Q_MAX}
      bind:value={text}
      bind:this={field}
      oninput={type}
    />
    {#if text !== ""}<button type="button" class="plain" onclick={clear}>Clear</button>{/if}
  </div>
  <label class="check">
    <input
      type="checkbox"
      checked={search.archived}
      onchange={(event) => send(event.currentTarget.checked)}
    />
    Show archived
  </label>
</form>

<div class="pages">
  <p class="count">
    {#if load.slow}Loading pages…{:else if list && list.documents.length > 0}{counted(list)}{/if}
  </p>

  {#if load.answer && !list}
    <Trouble answer={load.answer} missing="" again={load.again} />
  {:else if list?.documents.length === 0}
    <div class="note">
      <p>{counted(list)}</p>
      {#if !list.search.archived}<p class="quiet">Archived pages are not included.</p>{/if}
      {#if list.search.q !== ""}<button onclick={clear}>Clear the search</button>{/if}
    </div>
  {:else if list}
    {#each grouped(list) as { type, label, documents } (type)}
      <section aria-labelledby="type-{type}">
        <h2 id="type-{type}">{label}</h2>
        <ul>
          {#each documents as document (document.id)}
            <!-- The menu of a page (Duplicate, Change address and the rest) goes at the row's end. -->
            <li>
              <div class="name">
                <a href="/cms/pages/{document.id}">{document.title}</a>
                {#if document.url}<span class="address">{document.url}</span>{/if}
              </div>
              <Facts {document} />
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
</div>
