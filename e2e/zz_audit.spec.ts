import { writeFileSync, mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { test } from "@playwright/test";
import { open, SCREENS } from "./support";

mkdirSync("reports/audit", { recursive: true });
for (const screen of SCREENS) {
  test(screen.name, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
    const result: Record<string, unknown> = { errors };
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, screen);
      result.title = await page.title();
      result.h1 = await page.locator("h1").allTextContents();
      const axe = async () => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze())
        .violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, nodes: v.nodes.slice(0, 3).map((x) => ({ target: x.target.join(" "), html: x.html.slice(0, 160), why: x.any[0]?.message?.slice(0, 160) })) }));
      result.axeDesktop = await axe();
      for (const width of [360, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: width < 700 ? 740 : 900 });
        await page.waitForTimeout(150);
        result[`w${width}`] = await page.evaluate((w) => {
          const label = (e: Element) => `${e.tagName.toLowerCase()}.${(e.getAttribute("class") ?? "").split(" ").slice(0, 3).join(".")} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)}"`;
          const overflow = document.documentElement.scrollWidth - w;
          const wide = [...document.querySelectorAll("body *")].filter((e) => {
            const r = e.getBoundingClientRect();
            if (r.right <= w + 1 || !r.width) return false;
            for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return false;
            return true;
          }).slice(0, 5).map(label);
          const small = w > 800 ? [] : [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[role=checkbox],[role=radio],[role=switch],[role=tab],summary')].filter((e) => {
            const r = e.getBoundingClientRect();
            const s = getComputedStyle(e);
            if (!r.width || !r.height || s.visibility === "hidden" || r.width <= 1) return false;
            if (e.tagName === "A" && s.display === "inline") return false;
            // A larger pseudo-element or wrapping label widens the target.
            const after = getComputedStyle(e, "::after");
            const aw = parseFloat(after.width) || 0, ah = parseFloat(after.height) || 0;
            const lab = e.closest("label")?.getBoundingClientRect();
            const hw = Math.max(r.width, aw, lab?.width ?? 0), hh = Math.max(r.height, ah, lab?.height ?? 0);
            return hw < 43.5 || hh < 43.5;
          }).map((e) => { const r = e.getBoundingClientRect(); return `${label(e)} ${Math.round(r.width)}x${Math.round(r.height)}`; });
          return { overflow, wide, smallCount: small.length, small: small.slice(0, 12) };
        }, width);
        if (width === 360) {
          result.axeMobile = await axe();
          await page.screenshot({ path: `reports/audit/${screen.name}-360.png`, fullPage: true });
        }
      }
      await page.screenshot({ path: `reports/audit/${screen.name}-1440.png`, fullPage: true });
    } catch (error) {
      result.failed = String(error).slice(0, 600);
      await page.screenshot({ path: `reports/audit/${screen.name}-failed.png`, fullPage: true }).catch(() => {});
    }
    writeFileSync(`reports/audit/${screen.name}.json`, JSON.stringify(result, null, 1));
  });
}
