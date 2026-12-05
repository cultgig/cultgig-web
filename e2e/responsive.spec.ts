import { expect, test } from "@playwright/test";
import { open, SCREENS } from "./support";

const WIDTHS = [360, 390, 768, 1024, 1440];

for (const screen of SCREENS) {
  test(`${screen.name}: no sideways scroll`, async ({ page }) => {
    await open(page, screen);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 700 ? 740 : 900 });
      await expect
        .poll(() => page.evaluate(() => {
          const w = document.documentElement.clientWidth;
          // The page itself, plus anything cut off by the clipped root (not inside its own scroller).
          return [...document.querySelectorAll("#root *")].filter((element) => {
            const box = element.getBoundingClientRect();
            if (!box.width || box.right <= w + 1) return false;
            for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
              if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowX)) return false;
            }
            return true;
          }).slice(0, 3).map((element) => element.outerHTML.slice(0, 120));
        }), { message: `at ${width}px` })
        .toEqual([]);
    }
  });

  test(`${screen.name}: touch targets are 44px at 360`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const page = await context.newPage();
    await open(page, screen);
    const small = await page.evaluate(() => {
      const selector = "a[href],button,input:not([type=hidden]),select,textarea,summary,[role=checkbox],[role=radio],[role=switch],[role=tab]";
      return [...document.querySelectorAll(selector)].filter((element) => {
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        if (box.width <= 2 || box.height <= 2 || style.visibility === "hidden") return false;
        // Links inside a sentence are exempt (WCAG 2.5.8).
        if (element.tagName === "A" && style.display === "inline") return false;
        // A wrapping label, or an enlarged ::after, is part of the target.
        const label = element.closest("label")?.getBoundingClientRect();
        const after = getComputedStyle(element, "::after");
        const grown = (side: "width" | "height") => after.position === "absolute" ? parseFloat(after[side]) || 0 : 0;
        // Calendar days share a 7-column row: 44px tall, and as wide as the screen allows.
        const minWidth = element.closest('[role="grid"]') ? 40 : 43.5;
        return Math.max(box.width, label?.width ?? 0, grown("width")) < minWidth
          || Math.max(box.height, label?.height ?? 0, grown("height")) < 43.5;
      }).map((element) => {
        const box = element.getBoundingClientRect();
        return `${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 30)} <${element.tagName.toLowerCase()}> ${Math.round(box.width)}x${Math.round(box.height)}`;
      });
    });
    await context.close();
    expect(small).toEqual([]);
  });

  test(`${screen.name}: bars don't cover the end of the page at 360`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page, screen);
    const covered = await page.evaluate(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      const controls = [...document.querySelectorAll("#main-content :is(a[href],button,input:not([type=file]),select,textarea), footer a")]
        .filter((element) => {
          const box = element.getBoundingClientRect();
          return box.width > 2 && box.height > 2 && box.bottom > window.innerHeight - 200 && box.top < window.innerHeight;
        });
      return controls.filter((element) => {
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, Math.min(box.y + box.height / 2, window.innerHeight - 1));
        const bar = hit?.closest(".bottom-nav, .action-bar");
        return Boolean(bar && !bar.contains(element));
      }).map((element) => element.outerHTML.slice(0, 120));
    });
    expect(covered).toEqual([]);
  });
}
