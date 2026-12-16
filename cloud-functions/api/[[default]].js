// EdgeOne Makers Node.js Functions entry.
// Makers bundles this source during deployment and detects the Express framework from it.
// Keep the named `app` export and the literal `export default app`: the Makers builder
// uses both to classify this file as an Express app (a pre-bundled
// `export { minified as default }` is skipped as "No node functions found").
import app from '../../server/app.js'

export { app }
export default app
