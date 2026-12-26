// Tests E3 and E5: every asset of the seeded file answers, and the crop of the meta picture.
import { expect, test } from "@playwright/test";
import { imageSignature, openDb } from "@reddoorla/cms-core";
import sharp from "sharp";
import { KEY, PUBLIC, SEEDED } from "./helpers.ts";

interface AssetRow {
  id: string;
  filename: string;
  mime: string;
  size: number;
  width: number | null;
}

async function metadata(bytes: Buffer) {
  return sharp(bytes).metadata();
}

test("E3 every asset of the seeded file answers with its own type and size", async ({
  request,
}) => {
  const db = openDb({ url: `file:${SEEDED}/site.db`, readOnly: true });
  let rows: AssetRow[];
  try {
    const result = await db.client.execute(
      "SELECT id, filename, mime, size, width FROM assets ORDER BY id",
    );
    rows = result.rows.map((row) => ({
      id: String(row.id),
      filename: String(row.filename),
      mime: String(row.mime),
      size: Number(row.size),
      width: row.width === null ? null : Number(row.width),
    }));
  } finally {
    await db.close();
  }
  expect(rows).toHaveLength(21);

  for (const row of rows) {
    const address = `${PUBLIC}/cms/media/${row.id}/${encodeURIComponent(row.filename)}`;
    const original = await request.get(address, { maxRedirects: 0 });
    expect(original.status(), address).toBe(200);
    expect(original.headers()["content-type"], address).toBe(row.mime);
    expect((await original.body()).length, address).toBe(row.size);
    expect(original.headers()["x-robots-tag"], address).toBe("noindex");

    if (row.mime !== "image/svg+xml") {
      const resized = await request.get(`${address}?width=640`, {
        headers: { Accept: "image/webp" },
        maxRedirects: 0,
      });
      expect(resized.status(), address).toBe(200);
      expect(resized.headers()["x-robots-tag"], address).toBe("noindex");
      const meta = await metadata(await resized.body());
      expect(meta.format, address).toBe("webp");
      expect(meta.width, address).toBe(Math.min(640, row.width ?? 640));
    }
  }
});

// The meta picture's address on every page (the home document's, which each page shares).
const OG_IMAGE = `${PUBLIC}/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,49,1200,630&sig=cwkoqmBnOfkGyTlK5E6trc`;

const paths = ["/", "/aed-programs", "/our-story", "/community", "/contact"];

for (const path of paths) {
  test(`E5 ${path}: og:image is the crop, and it is 1200 by 630`, async ({ page, request }) => {
    await page.goto(path);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", OG_IMAGE);
    const response = await request.get(OG_IMAGE);
    expect(response.status()).toBe(200);
    const meta = await metadata(await response.body());
    expect({ width: meta.width, height: meta.height }).toEqual({ width: 1200, height: 630 });
  });
}

test("E5 a rect with the old signature is ignored: the whole picture, 1200 by 728", async ({
  request,
}) => {
  // The signature the address had before the crop: it covers the id alone, not a rect.
  const old = imageSignature(KEY, { id: "Z4W9e5bqstJ99Z7B", rect: "", fpX: "", fpY: "" });
  const address = `${PUBLIC}/cms/media/Z4W9e5bqstJ99Z7B/caltexmed.jpeg?rect=0,0,1200,630&sig=${old}`;
  const response = await request.get(address);
  expect(response.status()).toBe(200);
  const meta = await metadata(await response.body());
  expect({ width: meta.width, height: meta.height }).toEqual({ width: 1200, height: 728 });
});
