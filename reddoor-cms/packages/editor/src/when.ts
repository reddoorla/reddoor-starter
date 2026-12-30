const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const DATE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

/** A stored time as a person says it, in their own time zone. Empty when it is not a time. */
export function when(at: string, now = new Date()): string {
  const time = new Date(at);
  // To format it would throw, and one bad row would then hide the whole list.
  if (Number.isNaN(time.getTime())) return "";
  const today = time.toDateString() === now.toDateString();
  return today ? `today, ${TIME.format(time)}` : DATE.format(time);
}

/** The time alone, as in "3:42 PM". */
export const clock = (at: Date): string => TIME.format(at);
