import { fileURLToPath } from "node:url";
import vue from "@astrojs/vue";
import config from "../../astro.config.mjs";

/**
 * The academy wearing a company's own header, built to prove the seam
 * (DESIGN.md, "Bring your own header"): the starter's config with Astro's
 * Vue integration, and tests/own-header/SiteHeader.astro in place of
 * src/components/blocks/SiteHeader.astro, so the starter stays as it ships. A
 * company's copy points Base.astro's SiteHeader import at its own file instead.
 *
 *   npm install --no-save @astrojs/vue vue
 *   npx astro build --config tests/own-header/astro.config.mjs
 *
 * It builds to dist-own-header/, served like dist/ (tests/e2e/own-header.spec.ts).
 */
const header = fileURLToPath(
	new URL("../../src/components/blocks/SiteHeader.astro", import.meta.url),
);
const ownHeader = fileURLToPath(new URL("./SiteHeader.astro", import.meta.url));

export default {
	...config,
	outDir: "./dist-own-header",
	integrations: [...(config.integrations ?? []), vue()],
	vite: {
		...config.vite,
		plugins: [
			...(config.vite?.plugins ?? []),
			{
				name: "own-header",
				enforce: "pre",
				async resolveId(source, importer, options) {
					if (!source.endsWith("SiteHeader.astro") || importer === ownHeader) return null;
					const found = await this.resolve(source, importer, { ...options, skipSelf: true });
					return found?.id === header ? ownHeader : null;
				},
			},
		],
	},
};
