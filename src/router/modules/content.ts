export default {
  path: "/content",
  name: "ContentRoot",
  redirect: "/posts",
  meta: {
    icon: "ep/document",
    title: "内容",
    rank: 1
  },
  children: [
    {
      path: "/posts",
      name: "Posts",
      component: () => import("@/views/PostsView.vue"),
      meta: {
        title: "文章管理",
        icon: "ep:document",
        keepAlive: true
      }
    },
    {
      path: "/posts/edit",
      name: "PostEditor",
      component: () => import("@/views/PostEditorView.vue"),
      meta: {
        title: "编辑文章",
        showLink: false,
        activePath: "/posts"
      }
    },
    {
      path: "/taxonomy",
      name: "Taxonomy",
      component: () => import("@/views/TaxonomyView.vue"),
      meta: {
        title: "分类与标签",
        icon: "ep:collection-tag"
      }
    }
  ]
} satisfies RouteConfigsTable;
