// The widths a picture is asked for in a srcset (rule 26 of docs/tasks/07-demo.md). The ladder is
// task 06's rule 8, the fifteen steps the media endpoint answers.
const STEPS = [
  64, 128, 160, 320, 480, 640, 768, 828, 1024, 1200, 1440, 1920, 2048, 2560, 3840,
] as const;
const LARGEST_STEP = 3840;
const DEFAULT_WIDTHS = [640, 828, 1200, 2048, 3840] as const;

// The field's own width, when it has one. Prismic's image field has `dimensions`, empty for a
// picture that has none.
interface ImageLike {
  dimensions?: { width?: number | null } | null;
}

// The first step that holds a width, or the largest step when none does.
function stepFor(width: number): number {
  return STEPS.find((step) => step >= width) ?? LARGEST_STEP;
}

/**
 * The widths to offer for a picture, ascending and without repeats.
 *
 * Each given width is first taken up to its step. If the picture's own width is unknown, or is
 * not under the largest of them, all of them are offered. Otherwise the ones under the picture's
 * width are offered, then the first step that holds that width. That last one can be larger than
 * the picture; the endpoint then sends the pixels there are.
 */
export function cappedWidths(
  field: ImageLike | null | undefined,
  widths: readonly number[] = DEFAULT_WIDTHS,
): number[] {
  const mapped = [...new Set(widths.map(stepFor))].sort((a, b) => a - b);
  const own = field?.dimensions?.width;
  if (typeof own !== "number" || !(own < Math.max(...mapped))) return mapped;
  return [...mapped.filter((width) => width < own), stepFor(own)];
}
