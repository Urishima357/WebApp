import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (file) => readFileSync(join(root, file), "utf8");
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)],
);
const files = [...walk(join(root, "src")), ...walk(join(root, "public")), join(root, "index.html")];
for (const file of files) {
  assert(!file.endsWith(".svg"), file);
  if (/\.(tsx?|css|html|webmanifest)$/.test(file)) {
    const source = readFileSync(file, "utf8");
    assert(!/<svg\b|data:image\/svg|\.svg\b/i.test(source), file);
    assert(!source.includes("\u2014"), file);
  }
}

const ui = read("src/components/ui.tsx");
const css = read("src/styles/global.css");
const app = read("src/app/App.tsx");
const html = read("index.html");
const theme = read("src/styles/theme.css");
const palette = { espresso: '1a0f0a', bark: '3a2316', walnut: '5b3b2a', taupe: 'a68c7b', cream: 'f4efea' };
for (const [name, hex] of Object.entries(palette)) assert(theme.includes(`--palette-${name}: #${hex};`));
assert(!/legacy-workspace|brown-gold/.test(app + theme), "Operational pages must not have a separate palette");
const manifest = JSON.parse(read("public/manifest.webmanifest"));
assert.equal(manifest.theme_color, `#${palette.espresso}`);
assert.equal(manifest.background_color, `#${palette.cream}`);
assert(html.includes(`<meta name="theme-color" content="${manifest.theme_color}"`));
assert(ui.includes('width="640"') && ui.includes('height="420"'));
assert(ui.includes('priority ? "high" : "auto"'));
assert(app.includes('name="username" type="text" autoComplete="username"') && app.includes('autoComplete="current-password"'));
const staff = read('src/features/StaffAccounts.tsx');
assert(staff.includes('name="username"') && staff.includes('account.username'));
assert(!/name="email"|type="email"|form\.get\("email"\)/.test(app + staff));
assert(html.includes('<html lang="id">') && !/user-scalable=no|maximum-scale=1/.test(html));
assert(html.indexOf('getElementById(\'startup-retry\')') < html.indexOf('src="/src/main.tsx"'));
assert(html.includes('hidden>Muat ulang') && read("src/main.tsx").includes('getElementById("app-startup")?.remove()'));
assert(!/akun Keqing|16675435225937797520|Account may not be entitled/.test(read("public/ASSETS.md")));
assert(!/\/pilot|DemoApp|StoreProvider|Masuk demo/.test(app));
assert(!/Masuk demo|data contoh|akun demo/i.test(read("src/components/LoginLayout.tsx")));
const showroom = read("src/features/ShowroomCatalog.tsx");
assert(!/reference_photo|\/images\/showroom\/|Data contoh/.test(showroom));
assert(showroom.includes("/pilot/api/showroom/") && showroom.includes("Belum ada unit showroom"));
assert(showroom.includes("/status") && showroom.includes("Lepas reservasi") && showroom.includes("Tandai Terjual"));
const demo = read("src/app/DemoApp.tsx");
assert(demo.includes("document.startViewTransition"));
assert(demo.includes('className="dashboard-layout"') && demo.includes('className="revenue-details"'));
assert(read("src/features/Workshop.tsx").includes('className="mobile-work-orders"'));
assert(read("src/features/Showroom.tsx").includes('viewTransitionName: `motor-${v.id}`'));
assert(css.includes("prefers-reduced-motion: reduce"));
assert(!/transition\s*:\s*all\b/.test(css));
assert(!/(?:width|height|top|left)\s+\d+(?:ms|s)\b/.test(css));

const names = "grid wrench motor box receipt users truck chart settings shield clock bell receive wallet search camera edit alert plus arrow chevron check menu more logout print refresh".split(" ");
for (const name of names) {
  const png = readFileSync(join(root, "public/icons", `${name}.png`));
  assert.equal(png.readUInt32BE(16), 96, name);
  assert.equal(png.readUInt32BE(20), 96, name);
}
for (const icon of JSON.parse(read("public/manifest.webmanifest")).icons) {
  const png = readFileSync(join(root, "public", icon.src));
  const size = Number(icon.sizes.split("x")[0]);
  assert.equal(png.readUInt32BE(16), size);
  assert.equal(png.readUInt32BE(20), size);
}
console.log("UI static checks passed: raster assets, dimensions, startup fallback, login markup, and reduced-motion CSS.");
