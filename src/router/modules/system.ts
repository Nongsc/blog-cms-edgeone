export default {
  path: "/system",
  name: "SystemRoot",
  redirect: "/settings",
  meta: {
    icon: "ri/settings-3-line",
    title: "系统",
    rank: 5
  },
  children: [
    {
      path: "/settings",
      name: "Settings",
      component: () => import("@/views/SettingsView.vue"),
      meta: {
        title: "系统设置",
        icon: "ri/settings-3-line"
      }
    },
    {
      path: "/onboarding",
      name: "Onboarding",
      component: () => import("@/views/OnboardingView.vue"),
      meta: {
        title: "初始化向导",
        icon: "ri:list-check-2"
      }
    }
  ]
} satisfies RouteConfigsTable;
