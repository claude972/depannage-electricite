// usage.13 (2026-12-26): labels of the public home and of the floating navigation are at least 12 px,
// on one line, without overflow on narrow phones. Real app in Chromium.
import test from "node:test";
import assert from "node:assert/strict";
import { skip, withApp } from "./real-app-harness";

test("accueil public : libellés de 12 px au moins, sans débordement à 320, 360 et 390 px", { skip }, async () => {
  await withApp(async (open) => {
    for (const width of [320, 360, 390]) {
      const { page } = await open("client", width);
      const origin = new URL(page.url()).origin;
      await page.goto("about:blank");
      await page.goto(`${origin}/`);
      await page.waitForFunction("document.querySelectorAll('nav a, nav button').length > 0");
      const seen: { out: { text: string; size: number; clipped: boolean }[]; overflow: number } = await page.evaluate(() => {
        const out: { text: string; size: number; clipped: boolean }[] = [];
        const walker = document.createTreeWalker(document.getElementById("app")!, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const e = n.parentElement!, text = (n.textContent ?? "").trim();
          const box = e.getBoundingClientRect();
          if (text && box.width > 0 && box.height > 0) out.push({ text, size: parseFloat(getComputedStyle(e).fontSize), clipped: e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 });
        }
        return { out, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      assert.ok(seen.overflow <= 0, `${width}: ${seen.overflow}px overflow`);
      for (const label of ["Accueil", "Services", "Activité", "Compte", "Lieu d’intervention", "Je suis un", "Candidature électricien"]) {
        const found = seen.out.filter((o) => o.text === label);
        assert.ok(found.length, `${width}: « ${label} » shown`);
        for (const o of found) assert.ok(o.size >= 12 && !o.clipped, `${width}: ${JSON.stringify(o)}`);
      }
      assert.deepEqual(seen.out.filter((o) => o.size < 12), [], `${width}: nothing under 12 px`);
      if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/home-${width}.png` });
      await page.context().close();
    }
  });
});
