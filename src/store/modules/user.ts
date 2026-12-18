import { defineStore } from "pinia";
import {
  type userType,
  store,
  router,
  resetRouter,
  routerArrays,
  storageLocal
} from "../utils";
import { useMultiTagsStoreHook } from "./multiTags";
import { type DataInfo, removeToken, userKey } from "@/utils/auth";

/**
 * vue-pure-admin 的布局/导航组件通过 user store 读取当前用户。
 * 本 CMS 的会话是服务端口令 + HttpOnly Cookie（见 `cmsAuth.ts`），
 * 这里只做“展示层”的桥接：登录/登出统一走 cmsAuth store。
 */
export const useUserStore = defineStore("pure-user", {
  state: (): userType => ({
    avatar: storageLocal().getItem<DataInfo<number>>(userKey)?.avatar ?? "",
    username: storageLocal().getItem<DataInfo<number>>(userKey)?.username ?? "",
    nickname: storageLocal().getItem<DataInfo<number>>(userKey)?.nickname ?? "",
    roles: ["owner"],
    permissions: ["*:*:*"],
    isRemembered: false,
    loginDay: 7
  }),
  actions: {
    SET_AVATAR(avatar: string) {
      this.avatar = avatar;
    },
    SET_USERNAME(username: string) {
      this.username = username;
    },
    SET_NICKNAME(nickname: string) {
      this.nickname = nickname;
    },
    SET_ROLES(roles: Array<string>) {
      this.roles = roles;
    },
    SET_PERMS(permissions: Array<string>) {
      this.permissions = permissions;
    },
    SET_ISREMEMBERED(bool: boolean) {
      this.isRemembered = bool;
    },
    SET_LOGINDAY(value: number) {
      this.loginDay = Number(value);
    },
    /** 登录成功后同步展示用的用户名（凭据由 cmsAuth 通过 Cookie 持有）。 */
    syncFromAuth(user: { username?: string } | null) {
      this.username = user?.username || "";
      this.nickname = "";
      this.avatar = "";
      this.roles = ["owner"];
      this.permissions = ["*:*:*"];
      storageLocal().setItem(userKey, {
        username: this.username,
        roles: this.roles,
        permissions: this.permissions
      });
    },
    /** 登出：cmsAuth 调服务端清 Cookie，再清前端菜单/标签并回到登录页。 */
    async logOut() {
      const { useAuthStore } = await import("./cmsAuth");
      await useAuthStore().logout();
      this.username = "";
      this.nickname = "";
      this.avatar = "";
      this.roles = [];
      this.permissions = [];
      removeToken();
      storageLocal().removeItem(userKey);
      useMultiTagsStoreHook().handleTags("equal", [...routerArrays]);
      resetRouter();
      router.push("/login");
    }
  }
});

export function useUserStoreHook() {
  return useUserStore(store);
}
