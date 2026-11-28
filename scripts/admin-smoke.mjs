// Opens every admin page the way a signed-in manager does and fails if any shows an error page.
// This exists because a page can pass every unit test and still crash when the server renders it
// (a signed-in page once failed only for people with ADMIN_PIN set).
//
//   node scripts/admin-smoke.mjs [http://localhost:3000]
//   ADMIN_PIN=... node scripts/admin-smoke.mjs        (when the app has a PIN)
//
// Needs Node 22. It only reads pages and never prints the PIN.
const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const pin = process.env.ADMIN_PIN ?? "";

const pages = [
  "/admin",
  "/admin/conversations",
  "/admin/catalog",
  "/admin/catalog?pack=tv-retail",
  "/admin/places",
  "/admin/places?pack=tv-retail",
  "/admin/settings",
];

let cookie = "";
const need = await fetch(`${base}/admin`, { redirect: "manual" });
const needsLogin = (await need.text()).includes("Store manager sign-in");

if (needsLogin) {
  if (!pin) {
    console.error("FAIL: the admin asks for a PIN. Run again with ADMIN_PIN set.");
    process.exit(1);
  }
  const res = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pin }),
  });
  if (!res.ok) {
    console.error(`FAIL: sign-in was refused (${res.status}).`);
    process.exit(1);
  }
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
}

let failed = 0;
for (const p of pages) {
  const res = await fetch(`${base}${p}`, { headers: cookie ? { cookie } : {} });
  const html = await res.text();
  const broken = res.status !== 200 || /Application error|server-side exception/i.test(html) || html.includes("Store manager sign-in");
  const h1 = /<h1[^>]*>([^<]*)/.exec(html)?.[1] ?? "";
  console.log(`${broken ? "FAIL" : "ok  "} ${res.status} ${p}  ${h1}`);
  if (broken) failed++;
}
console.log(failed ? `\n${failed} page(s) failed.` : "\nAll admin pages render.");
process.exit(failed ? 1 : 0);
