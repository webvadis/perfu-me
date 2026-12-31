// Build do cliente com Bun.build: bundle React em produção, CSS do
// Tailwind v4 (via bun-plugin-tailwind) e as 150 folhas de sprite como
// assets com hash no nome. Gera client/dist/index.html + assets/.

import { rm } from "node:fs/promises";
import { join } from "node:path";
import tailwind from "bun-plugin-tailwind";

const clientDir = import.meta.dir;
const outdir = join(clientDir, "dist");

await rm(outdir, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [join(clientDir, "src", "main.tsx")],
  outdir,
  target: "browser",
  minify: true,
  sourcemap: "none",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  naming: {
    entry: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    asset: "assets/[name]-[hash].[ext]",
  },
  // Sem publicPath, o Bun devolve o import de asset só com o nome do
  // arquivo ("folha-00-<hash>.jpg"), sem a pasta: a foto do frasco vira
  // url(folha-00-....jpg) e o fallback SPA devolve HTML (caixa em
  // branco). O caminho precisa ser absoluto ("/assets/..."), não
  // relativo ("./assets/..."): na ficha com URL própria
  // (/perfume/<slug>), o relativo resolveria para /perfume/assets/...
  // e quebraria bundle, CSS e fotos.
  publicPath: "/",
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const js = result.outputs.find((o) => o.kind === "entry-point");
const css = result.outputs.find((o) => o.path.endsWith(".css"));
if (!js) {
  console.error("build do cliente não gerou o bundle JS");
  process.exit(1);
}

// Caminhos absolutos no HTML também: o index é servido em qualquer
// rota (fallback SPA), inclusive /perfume/<slug>.
const absolute = (path) => `/${path.slice(outdir.length + 1)}`;
let html = await Bun.file(join(clientDir, "index.html")).text();
html = html.replace(
  '<script src="./src/main.tsx" type="module"></script>',
  `${css ? `<link rel="stylesheet" href="${absolute(css.path)}" />\n    ` : ""}<script src="${absolute(js.path)}" type="module"></script>`,
);
await Bun.write(join(outdir, "index.html"), html);

console.log(
  `cliente buildado: ${result.outputs.length} arquivos em client/dist (js ${absolute(js.path)}${css ? `, css ${absolute(css.path)}` : ""})`,
);
