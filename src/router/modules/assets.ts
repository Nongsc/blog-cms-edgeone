export default {
  path: "/assets",
  name: "AssetsRoot",
  redirect: "/media",
  meta: {
    icon: "ep/picture",
    title: "资源",
    rank: 4
  },
  children: [
    {
      path: "/media",
      name: "Media",
      component: () => import("@/views/MediaView.vue"),
      meta: {
        title: "图片库",
        icon: "ep:picture-rounded"
      }
    },
    {
      path: "/lint",
      name: "Lint",
      component: () => import("@/views/LintView.vue"),
      meta: {
        title: "质检报告",
        icon: "ep:circle-check"
      }
    }
  ]
} satisfies RouteConfigsTable;
