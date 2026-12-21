import { chromium } from "playwright";
import { createServer } from "http";
import { readFileSync, statSync, existsSync } from "fs";
import { join, extname } from "path";
import { fileURLToPath } from "url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const artifacts = "/opt/cursor/artifacts";

const mime = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
};

function handler(req, res) {
  let urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (urlPath === "/") urlPath = "/index.html";
  const filePath = join(root, urlPath);
  if (!filePath.startsWith(root) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const ext = extname(filePath);
  res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream" });
  res.end(readFileSync(filePath));
}

const server = createServer(handler);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

const browser = await chromium.launch();
const errors = [];

async function auditPage(page, label) {
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`${label}: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`${label}: ${err.message}`));
}

async function shot(viewport, outfile) {
  const page = await browser.newPage({ viewport });
  await auditPage(page, `${viewport.width}x${viewport.height}`);
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);

  const broken = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll("img")].filter((img) => {
      const attr = img.getAttribute("src");
      return attr && attr.length > 0 && img.id !== "lightbox-img";
    });
    return imgs
      .filter((img) => !img.complete || img.naturalWidth === 0)
      .map((img) => img.getAttribute("src"));
  });

  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
  });

  await page.screenshot({ path: join(artifacts, outfile), fullPage: true });

  const privacy = await page.locator('a[href="vintage-vinyl/privacy-policy.html"]').first();
  await privacy.click();
  await page.waitForURL(/privacy-policy/);
  const privacyOk = page.url().includes("vintage-vinyl/privacy-policy.html");

  await page.close();
  return { broken, overflow, privacyOk };
}

const desktop = await shot({ width: 1440, height: 900 }, "preview-desktop.png");
const phone = await shot({ width: 390, height: 844 }, "preview-phone.png");

await browser.close();
server.close();

const report = {
  desktop,
  phone,
  consoleErrors: errors,
};

console.log(JSON.stringify(report, null, 2));

if (desktop.broken.length || phone.broken.length || desktop.overflow || phone.overflow || !desktop.privacyOk || !phone.privacyOk || errors.length) {
  process.exit(1);
}