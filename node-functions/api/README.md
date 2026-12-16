# EdgeOne Node Functions

该目录由 `scripts/build-api.mjs` 生成，入口文件是 `[[default]].js`。
请修改 `server/` 下的源码并运行 `pnpm build:api`，不要直接编辑打包产物。

EdgeOne Makers 只从项目根目录的 `node-functions/` 收集 Node Functions；`cloud-functions/` 不会生成路由。
该目录需要提交到 Git，入口默认导出 Express 应用。
