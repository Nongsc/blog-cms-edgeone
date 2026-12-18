import { type RouteComponent, type RouteRecordRaw, type Router, createRouter } from "vue-router";
import { getConfig } from "@/config";
import NProgress from "@/utils/progress";
import { buildHierarchyTree } from "@/utils/tree";
import remainingRouter from "./modules/remaining";
import { useMultiTagsStoreHook } from "@/store/modules/multiTags";
import { usePermissionStoreHook } from "@/store/modules/permission";
import { useAuthStore } from "@/store/modules/cmsAuth";
import { useUserStoreHook } from "@/store/modules/user";
import { ascending, getHistoryMode, formatTwoStageRoutes, formatFlatteningRoutes, addPathMatch, handleAliveRoute } from "./utils";

/**
 * 本 CMS 的菜单是纯静态的：`src/router/modules/*.ts` 里的路由模块沿用
 * vue-pure-admin 的路由结构（path / name / component / meta.title / meta.icon / meta.rank）。
 * 不请求后端路由，也不包含任何示例（mock）页面。
 */
const modules: Record<string, any> = import.meta.glob(["./modules/**/*.ts", "!./modules/**/remaining.ts"], { eager: true });

const routes: any[] = [];
Object.keys(modules).forEach(key => {
  routes.push(modules[key].default);
});

export const constantRoutes: Array<RouteRecordRaw> = formatTwoStageRoutes(formatFlatteningRoutes(buildHierarchyTree(ascending(routes.flat(Infinity)))));

export const constantMenus: Array<RouteComponent> = ascending(routes.flat(Infinity)).concat(...(remainingRouter as any));

export const remainingPaths = Object.keys(remainingRouter).map(v => (remainingRouter as any)[v].path);

export const router: Router = createRouter({
  history: getHistoryMode(import.meta.env.VITE_ROUTER_HISTORY || "hash"),
  routes: constantRoutes.concat(...(remainingRouter as any)),
  strict: true,
  scrollBehavior(_to, _from, savedPosition) {
    if (savedPosition) return savedPosition;
    return { left: 0, top: 0 };
  }
});

const loadedPaths = new Set<string>();
export function resetLoadedPaths() {
  loadedPaths.clear();
}

/** 退出登录时重置路由（清空权限菜单与缓存的页面）。 */
export function resetRouter() {
  router.clearRoutes();
  for (const route of constantRoutes) router.addRoute(route);
  (router.options.routes as any) = constantRoutes;
  usePermissionStoreHook().clearAllCachePage();
  resetLoadedPaths();
}

const whiteList = ["/login"];

router.beforeEach(async (to: any, from, next) => {
  to.meta.loaded = loadedPaths.has(to.path);
  if (!to.meta.loaded) NProgress.start();

  if (to.meta?.keepAlive) handleAliveRoute(to, "add");

  const auth = useAuthStore();
  if (!auth.ready) await auth.fetchMe();

  const Title = getConfig().Title;
  if (to.meta?.title) document.title = Title ? `${to.meta.title} | ${Title}` : (to.meta.title as string);

  if (!auth.user) {
    if (whiteList.includes(to.path)) {
      next();
    } else {
      next({ path: "/login", query: to.fullPath && to.fullPath !== "/" ? { redirect: to.fullPath } : undefined });
    }
    return;
  }

  if (to.path === "/login") {
    next({ path: "/" });
    return;
  }

  // 登录后首次进入：用静态路由组装 vue-pure-admin 的菜单/标签页。
  const permission = usePermissionStoreHook();
  if (permission.wholeMenus.length === 0) {
    permission.handleWholeMenus([]);
    addPathMatch();
  }
  useUserStoreHook().syncFromAuth(auth.user);
  useMultiTagsStoreHook().handleTags("push", {
    path: to.path,
    name: to.name,
    meta: to.meta
  } as any);
  next();
});

router.afterEach(to => {
  loadedPaths.add(to.path);
  NProgress.done();
});

export default router;
