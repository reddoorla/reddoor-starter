<script lang="ts">
  // PROOF OF CONCEPT (branch claude/cms-own-poc, never merged). Stands in for
  // the editor app: it frames the site's page, hears every on-page edit, and
  // sets the fields that have no text on the page to click (a Select here).
  import { onMount } from "svelte";

  let frame: HTMLIFrameElement;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let slices = $state<any[]>([]);
  let last = $state("");
  let cta = $derived(slices.findIndex((s) => s.slice_type === "cta_banner"));

  onMount(() => {
    const onmessage = (event: MessageEvent) => {
      if (event.data?.source !== "cms-poc") return;
      slices = event.data.slices;
      last = event.data.message;
    };
    window.addEventListener("message", onmessage);
    return () => window.removeEventListener("message", onmessage);
  });

  function setBackground(value: string) {
    frame.contentWindow?.postMessage(
      { source: "cms-editor", type: "set", path: `${cta}/primary/background`, value },
      "*",
    );
  }
</script>

<div style="display:grid;grid-template-columns:1fr 20rem;height:100vh">
  <iframe
    bind:this={frame}
    title="Page being edited"
    src="/dev/cms-poc"
    style="width:100%;height:100%;border:0"
  ></iframe>
  <aside
    data-cms-panel
    style="padding:1rem;font:14px/1.5 system-ui;overflow:auto;border-left:1px solid #ccc"
  >
    <h1 style="font-weight:600">Editor panel</h1>
    <p data-cms-last>Last edit heard: {last || "none yet"}</p>
    <p>Slices: {slices.map((s) => s.slice_type).join(", ")}</p>
    <label style="display:block;margin-top:1rem">
      CTA banner background
      <select onchange={(e) => setBackground(e.currentTarget.value)} disabled={cta < 0}>
        <option>dark</option><option>light</option><option>white</option>
      </select>
    </label>
  </aside>
</div>
