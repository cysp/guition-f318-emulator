import assert from "node:assert/strict";
import { test } from "node:test";

import { PNG } from "pngjs";

import { reference } from "../firmware/references.ts";
import { launch } from "./launch.ts";

void test("factory clock, wheel, keys and quick touch through the production viewer", async (t) => {
  const { page } = await launch(t, ".local/factory.bin");
  const canvas = page.locator("canvas");

  async function see(name: string) {
    const verdict = await page.waitForFunction(
      (base64) => {
        const expected = atob(base64);
        const ctx = document.querySelector("canvas")?.getContext("2d");
        if (!ctx) throw Error("No display");
        let i = 0;
        for (const [y, height] of [
          [45, 65],
          [145, 70],
        ] as const) {
          const data = ctx.getImageData(80, y, 200, height).data;
          for (const value of data) if (value !== expected.charCodeAt(i++)) return false;
        }
        return i === expected.length;
      },
      Buffer.from(reference(name)).toString("base64"),
      { timeout: 15000, polling: 80 },
    );
    assert.equal(await verdict.jsonValue(), true, name);
  }

  await page.locator("#log").getByText("BOOT_FINISHED").waitFor({ timeout: 30000 });
  await see("clock");

  await canvas.hover();
  await page.mouse.wheel(0, -40);
  await see("start");

  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await see("increase");
  await page.keyboard.press("ArrowLeft");
  await see("decrease");

  // Allow composition to catch up to the canvas store and check the large digits.
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  const shot = PNG.sync.read(await canvas.screenshot());
  let white = 0;
  for (let y = Math.round(shot.height * 0.42); y < shot.height * 0.59; y++)
    for (let x = Math.round(shot.width * 0.24); x < shot.width * 0.76; x++)
      if (shot.data.readUInt8((y * shot.width + x) * 4) > 170) white++;
  assert(white > 300, "timer digits missing from composed image: " + white);
  if (process.env.F318_SCREENSHOT) await page.screenshot({ path: process.env.F318_SCREENSHOT });

  const box = await canvas.boundingBox();
  assert(box);
  await page.mouse.click(box.x + (125 * box.width) / 360, box.y + (75 * box.height) / 360);
  await see("touch");
});
