/**
 * 本 CMS 只有一个管理员角色，菜单与路由全部由 `src/router/modules/*.ts` 静态定义，
 * 不向后端请求动态路由（也不包含 vue-pure-admin 示例里的 mock 路由）。
 */
export async function getAsyncRoutes() {
  return { code: 0, data: [] as Array<Record<string, unknown>> };
}
