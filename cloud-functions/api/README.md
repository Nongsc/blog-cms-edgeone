# EdgeOne Makers Node.js Functions

`[[default]].js` is the hand-written entry wrapper for EdgeOne Makers. It imports the Express app from `server/app.js` and exports it as both named `app` and default (`export default app`).

Do not replace it with an esbuild/minified bundle. Makers statically analyzes the entry to detect Express and requires a named `app` export; a pre-bundled `export { minified as default }` is skipped with `No node functions found`.

`pnpm build` only builds the frontend (`dist/`). EdgeOne Makers bundles this Node function from the source during deployment. Run `pnpm dev` or `pnpm start` to run the API locally.
