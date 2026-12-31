import assert from "node:assert/strict";
import { test } from "node:test";

import { PNG } from "pngjs";

import { diagnostic } from "../firmware/diagnostic.ts";
import { launch } from "./launch.ts";

void test("production viewer drives guest, redraws, reloads, transfers control and restarts", async (t) => {
  const { page, origin, browser } = await launch(t, diagnostic);
  const canvas = page.locator("canvas");
  const log = page.locator("#log");

  const see = async (s: string | RegExp) => {
    await log.getByText(s).waitFor();
  };
  await see("ready 181 1 0");

  const pixel = async (colour: number) =>
    page.waitForFunction((c) => {
      const pair = document
        .querySelector("canvas")
        ?.getContext("2d")
        ?.getImageData(179, 180, 2, 1).data;
      if (!pair) throw Error("No display");
      const expected = [255, 0, 0, 255, 0, c === 1 ? 255 : 0, c === 2 ? 255 : 0, 255];
      return expected.every((value, i) => pair[i] === value);
    }, colour);

  await pixel(1);
  await canvas.focus();
  await page.keyboard.press("ArrowRight");
  await see("dial 2 0 1");
  await pixel(2);

  await page.reload();
  await pixel(2);

  await canvas.hover();
  await page.mouse.wheel(0, 40);
  await see("dial 3 0 0");
  await pixel(1);

  await page.locator("[data-mode=panel]").click();
  const box = await canvas.boundingBox();
  assert(box);
  const xy = (n: number) => (box.width * (n + 0.5)) / 360;
  await page.mouse.move(box.x + xy(261), box.y + xy(151));
  await page.mouse.down();
  await see("touch 1 261 151");
  await page.mouse.move(box.x + xy(152), box.y + xy(267));
  await see("touch 1 152 267");
  await page.mouse.up();
  await see("touch 0 0 0");

  const composed = PNG.sync.read(await canvas.screenshot());
  const rgb = (x: number, y: number) =>
    composed.data.subarray(4 * (y * composed.width + x), 4 * (y * composed.width + x) + 3);
  assert.notDeepEqual([...rgb(3, 3)], [0, 0, 0]);
  assert.deepEqual([...rgb(100, 100)], [0, 0, 0]);
  const mid = Math.floor(composed.width / 2);
  const marker = rgb(mid, mid);
  const [red, green, blue] = [
    marker.readUInt8(0),
    marker.readUInt8(1),
    marker.readUInt8(2),
  ] as const;
  assert(green > 30 && green > red && green > blue, "green guest marker visible in compositor");

  const other = await browser.newPage();
  await other.goto(origin);
  await other.getByText("Observer").waitFor();
  assert(await other.locator("#b").isDisabled());

  await page.locator("#yield").click();
  await other.getByText("Controller").waitFor();
  await page.locator("[data-mode=raw]").click();
  await page.mouse.move(box.x + xy(180), box.y + xy(180));
  const readout = page.locator("#last");
  assert.equal(await readout.innerText(), "180,180 · RGBA 0 255 0 255");

  const record = (await log.innerText()).match(/^@F1 [^\r\n]+/gm)?.at(-1);
  assert(record);
  const next = Number(record.split(" ")[1]) + 1;
  await other.locator("#b").click();
  await see("@F1 " + next + " dial 2 1 1");
  await see("@F1 " + (next + 1) + " dial 2 0 1");
  await pixel(2);
  assert.equal(await readout.innerText(), "180,180 · RGBA 0 0 255 255");
  await page.locator("[data-mode=panel]").click();

  const third = await browser.newPage();
  await third.goto(origin);
  await third.getByText("Observer").waitFor();
  await other.locator("#yield").click();
  await third.getByText("Controller").waitFor({ timeout: 3000 });
  await third.locator("#yield").click();
  await page.getByText("Controller").waitFor();
  await third.close();
  await other.close();

  const generation = Number(await page.locator("#status").getAttribute("data-generation"));
  assert(generation > 0);
  await page.locator("#restart").click();
  await page
    .locator('#status[data-generation="' + (generation + 1) + '"]')
    .getByText("Running")
    .waitFor();
  await pixel(1);
  await see("ready 181 1 0");
  assert(!(await log.innerText()).includes("dial 2"));

  // Chip reset keeps the console. Wait for this boot's guest, not the old ready line.
  await page.locator("#reset").click();
  await page.locator("#last").getByText("Reset requested").waitFor();
  await see(/@F1 0 ready 181 1 0.*@F1 0 ready 181 1 0/s);
  await page.locator("#b").click();
  await see("@F1 1 dial 2 1 1");
  await see("@F1 2 dial 2 0 1");
  await pixel(2);

  await page.setViewportSize({ width: 375, height: 750 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

void test("trackpad accumulation, focus, pointer ownership and release on disconnect", async (t) => {
  const { page, origin, browser } = await launch(t, diagnostic);
  const canvas = page.locator("canvas");
  await page.locator("#log").getByText("ready 181 1 0").waitFor();

  await canvas.dispatchEvent("wheel", { deltaY: -12.5 });
  await canvas.dispatchEvent("wheel", { deltaY: -27.5 });
  await page.locator("#log").getByText("dial 2 0 1").waitFor();

  const last = await page.evaluate(() => {
    const display = document.querySelector("canvas");
    const raw = document.querySelector<HTMLButtonElement>("[data-mode=raw]");
    const panel = document.querySelector<HTMLButtonElement>("[data-mode=panel]");
    if (!display || !raw || !panel) throw Error("Missing display controls");

    const wheel = (deltaY: number) =>
      display.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true }));
    wheel(30);
    raw.click();
    panel.click();
    wheel(10);
    return document.querySelector("#last")?.textContent;
  });
  assert.equal(last, "b", "partial wheel motion crossed inspection mode");

  await page.locator("[data-mode=raw]").click();
  await canvas.focus();
  await page.keyboard.press("ArrowUp");
  await canvas.click();
  await page.locator("[data-mode=panel]").click();

  const box = await canvas.boundingBox();
  assert(box);
  const cdp = await page.context().newCDPSession(page);
  const first = { id: 1, x: box.x + box.width * 0.35, y: box.y + box.height * 0.35 };
  const second = { ...first, id: 2, x: first.x + 60 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [first, second] });
  await page.locator("#log").getByText("touch 1").waitFor();

  const other = await browser.newPage();
  await other.goto(origin);
  await other.getByText("Observer").waitFor();
  await page.close();
  await other.getByText("Controller").waitFor();
  await other.locator("#log").getByText("touch 0 0 0").waitFor();
  const log = await other.locator("#log").innerText();
  assert.equal(log.match(/touch 1 /g)?.length, 1);
  assert.equal(log.match(/dial 2 1 /g)?.length, 1);
});

void test("a stale controller can still release a held touch and restart", async (t) => {
  const { page } = await launch(t, diagnostic);
  const log = page.locator("#log");
  await log.getByText("ready 181 1 0").waitFor();

  const screen = page.locator("canvas");
  await screen.hover({ position: { x: 100, y: 100 } });
  await page.mouse.down();
  await log.getByText("touch 1").waitFor();

  // Simulate a suspended controller between status and pointer release.
  await page.evaluate(() => {
    const now = performance.now.bind(performance);
    performance.now = () => now() + 4000;
    document
      .querySelector("canvas")
      ?.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 }));
    performance.now = now;
  });
  await log.getByText("touch 0 0 0").waitFor({ timeout: 3000 });
  await page.mouse.up();

  const generation = Number(await page.locator("#status").getAttribute("data-generation"));
  const stale = await page.evaluate(() => {
    const now = performance.now.bind(performance);
    performance.now = () => now() + 4000;
    // Refresh the controls before another status update can arrive.
    document.querySelector<HTMLButtonElement>("#pause")?.click();
    const restart = document.querySelector<HTMLButtonElement>("#restart");
    const reset = document.querySelector<HTMLButtonElement>("#reset");
    if (!restart || !reset) throw Error("Missing controls");
    const result = [reset.disabled, restart.disabled];
    restart.click();
    performance.now = now;
    return result;
  });
  assert.deepEqual(stale, [true, false], "only restart should remain available");
  await page
    .locator('#status[data-generation="' + (generation + 1) + '"]')
    .getByText("Running")
    .waitFor();
  await log.getByText("ready 181 1 0").waitFor();
});
