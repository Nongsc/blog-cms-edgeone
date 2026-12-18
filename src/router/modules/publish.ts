export default {
  path: "/publish",
  name: "PublishRoot",
  redirect: "/changeset",
  meta: {
    icon: "ep/promotion",
    title: "发布",
    rank: 3
  },
  children: [
    {
      path: "/changeset",
      name: "Changeset",
      component: () => import("@/views/ChangesetView.vue"),
      meta: {
        title: "草稿集",
        icon: "ep:box"
      }
    },
    {
      path: "/deploy",
      name: "Deploy",
      component: () => import("@/views/DeployView.vue"),
      meta: {
        title: "部署记录",
        icon: "ep:promotion"
      }
    }
  ]
} satisfies RouteConfigsTable;
