<script lang="ts">
  import type { Role } from "@reddoorla/cms-core";
  import { ROLES } from "./people.ts";

  // The roles this person may give, and no others. Rule 6 of docs/tasks/19-people-screen.md.
  let { may, value = $bindable() }: { may: readonly Role[]; value: Role } = $props();
</script>

<fieldset>
  <legend>Role</legend>
  {#each ROLES.filter(({ role }) => may.includes(role)) as { role, label, may: sentence } (role)}
    <label>
      <input type="radio" name="role" value={role} bind:group={value} />
      <span><strong>{label}</strong> {sentence}</span>
    </label>
  {/each}
</fieldset>
