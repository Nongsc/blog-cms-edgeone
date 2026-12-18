// 这里存放本地图标，在 src/layout/index.vue 文件中加载，避免在首启动加载
// 菜单/路由 meta.icon 使用的字符串图标必须先在这里 addIcon，离线可用。
import { getSvgInfo } from "@pureadmin/utils";
import { addIcon } from "@iconify/vue/dist/offline";

// https://icon-sets.iconify.design/ep/
import EpHomeFilled from "~icons/ep/home-filled?raw";
import EpDataBoard from "~icons/ep/data-board?raw";
import EpDocument from "~icons/ep/document?raw";
import EpCollectionTag from "~icons/ep/collection-tag?raw";
import EpSetting from "~icons/ep/setting?raw";
import EpEditPen from "~icons/ep/edit-pen?raw";
import EpFiles from "~icons/ep/files?raw";
import EpPromotion from "~icons/ep/promotion?raw";
import EpBox from "~icons/ep/box?raw";
import EpPicture from "~icons/ep/picture?raw";
import EpPictureRounded from "~icons/ep/picture-rounded?raw";
import EpCircleCheck from "~icons/ep/circle-check?raw";
import EpMagicStick from "~icons/ep/magic-stick?raw";

// https://icon-sets.iconify.design/ri/
import RiSettings3Line from "~icons/ri/settings-3-line?raw";
import RiListCheck2 from "~icons/ri/list-check-2?raw";
import RiSearchLine from "~icons/ri/search-line?raw";
import RiInformationLine from "~icons/ri/information-line?raw";

const icons = [
  ["ep/home-filled", EpHomeFilled],
  ["ep/data-board", EpDataBoard],
  ["ep/document", EpDocument],
  ["ep/collection-tag", EpCollectionTag],
  ["ep/setting", EpSetting],
  ["ep/edit-pen", EpEditPen],
  ["ep/files", EpFiles],
  ["ep/promotion", EpPromotion],
  ["ep/box", EpBox],
  ["ep/picture", EpPicture],
  ["ep/picture-rounded", EpPictureRounded],
  ["ep/circle-check", EpCircleCheck],
  ["ep/magic-stick", EpMagicStick],
  ["ri/settings-3-line", RiSettings3Line],
  ["ri/list-check-2", RiListCheck2],
  ["ri/search-line", RiSearchLine],
  ["ri/information-line", RiInformationLine]
];

icons.forEach(([name, icon]) => {
  addIcon(name as string, getSvgInfo(icon as string));
});
