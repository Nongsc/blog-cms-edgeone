export default {
  path: "/site",
  name: "SiteRoot",
  redirect: "/config",
  meta: {
    icon: "ep/setting",
    title: "站点配置",
    rank: 2
  },
  children: [
    {
      path: "/config",
      name: "Config",
      component: () => import("@/views/ConfigView.vue"),
      meta: {
        title: "站点配置",
        icon: "ep:edit-pen"
      }
    },
    {
      path: "/extensions",
      name: "Extensions",
      component: () => import("@/views/ExtensionsView.vue"),
      meta: {
        title: "主题与插件",
        icon: "ep/magic-stick"
      }
    },
    {
      path: "/schema",
      name: "Schema",
      component: () => import("@/views/SchemaView.vue"),
      meta: {
        title: "字段契约",
        icon: "ep:files"
      }
    }
  ]
} satisfies RouteConfigsTable;
