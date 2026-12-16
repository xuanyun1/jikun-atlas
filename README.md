# 荒野图志

版本 **0.5.0**

本地查看《饥困荒野》存档地图的工具，包含桌面端、Android 独立版和手机 PWA。默认完全离线运行，不依赖在线服务或云端账号。

## 功能

- 桌面端自动发现 MuMu Player 12，使用 Root 只读读取游戏进程，抓取当前世界的地形、道路、全局物件标记和坐标。
- 保存主世界与地下地图；同一存档自动归组，支持重命名、删除本地副本、导出 JSON 和 PNG。
- 导出的 PNG 内嵌完整存档 JSON，可直接导入手机版（APK/PWA）继续查看；图例跟随导出前的筛选条件。
- 地图支持拖动、缩放、全图、原生地形纹理、地形名称、道路、网格、物件图标、中文名称、搜索和来源筛选。
- 默认只显示首领、可疑的大理石及其基座；首领刷新点、生物、物资等其他类型可在筛选面板中勾选。
- Android 独立版内置本地服务与网页界面，可在游戏内一键读取当前世界，支持画中画悬浮、JSON/PNG 导入导出和离线使用。
- 手机 PWA 可从浏览器使用，支持离线缓存、触控地图、页内小窗和存档导入。安装到主屏幕后可像普通应用启动。
- 无 npm 第三方依赖，无 CDN、外部字体或在线地图服务。

## 运行环境

- **桌面端**：Windows 10/11，Node.js 22 或更新版本。
- **实时采集**：本机安装 MuMu Player 12，游戏进程 `com.tencent.dontstarve` 已启动并进入目标世界，模拟器内的 Root 已授权。抓取只读内存需要 Root；已保存地图的浏览、筛选和导出不需要 Root 或启动模拟器。
- **Android 独立版**：Android 8.0 或更新版本；一键读取需要设备已 Root 并已授权本应用。导入、查看、导出不需要 Root。
- **重新构建 Android APK**：JDK 17 或更新版本、Android SDK Platform 34 和 build-tools 34.0.0，设置 `JAVA_HOME` 与 `ANDROID_SDK_ROOT`。

## 桌面端

1. 双击 `启动地图.bat`，或在本目录运行：

   ```powershell
   npm start
   ```

2. 浏览器打开 <http://127.0.0.1:47831>。
3. 在模拟器中进入目标世界，保持游戏运行，然后在页面右上角点击 **扫描并显示**。
4. 地图会保存在 `desktop/data/worlds/`，存档名称等信息保存在 `desktop/data/archives/`。这两处是本机数据，不会上传，也不包含在本仓库中。

当前版本默认读取并解析 `desktop/resources/map-1000.ab` 中的内置模板资源。若设备检测正常，也会从 MuMu 的磁盘中只读提取最新地图资源包；地图资源文件缺失时，仍可查看已保存的存档。

## Android 独立版

可直接安装的 APK：

[`mobile/android/fullmapvision-mobile.apk`](mobile/android/fullmapvision-mobile.apk)

- 在模拟器中进入目标世界后，打开应用并点击 **读取**。需要 Root 权限，只读访问游戏进程内存。
- 首页的 **读取**、空页面的读取按钮和存档抽屉中的一键读取使用同一采集流程。
- 支持导入桌面版导出的 JSON 或含存档的 PNG，支持导出 JSON 和带当前图例的 PNG。
- **悬浮**按钮进入 Android 画中画模式，可以叠在游戏上查看地图。
- 游戏版本或库结构变化时，在 **存档 → 采集结构设置** 中更新 RVA。应用内会同时保留旧版 RVA 回退。

Android APK 的“一键读取”采集当前地图层的全局预制体物件缓存；桌面版还会额外合并已加载场景和小地图缓存，因此少数只在当前场景临时出现的物件不会出现在 APK 的扫描结果中。默认显示的首领、可疑的大理石及其基座不受此限制。

## 手机 PWA

```powershell
npm run build:mobile
npm run start:mobile
```

然后打开 <http://127.0.0.1:47832>。首次使用前需要先执行构建。

PWA 的本机采集桥（`mobile/collector/`）与桌面版共用解析代码，需要 Termux、Node.js 和 Root。普通查看和导入功能不需要采集桥。手机 APK 用户不需要这一步。

## 构建 Android APK

在仓库根目录运行：

```powershell
npm run build:android
```

构建脚本会先生成 PWA 资源，再编译、打包并使用 `mobile/android/debug.keystore` 签名，输出文件为 `mobile/android/fullmapvision-mobile.apk`。该调试密钥仅用于本地构建与测试；正式分发时请换成自己的签名密钥。

## 项目结构

| 路径 | 内容 |
| --- | --- |
| `desktop/` | 桌面端本地服务、地图渲染、采集逻辑和地图资源 |
| `desktop/public/` | 桌面端网页界面和本地游戏素材 |
| `desktop/resources/` | 内置地图模板资源包 |
| `mobile/` | 手机 PWA 源码、构建脚本和采集桥 |
| `mobile/android/` | Android 独立版源码、资源、构建脚本和已构建 APK |
| `mobile/collector/` | PWA 的本机采集辅助代码 |

运行期生成的 `.runtime/`、`desktop/data/`、`mobile/dist/` 和 `mobile/android/build/` 已被 `.gitignore` 排除。

## 游戏版本与 RVA

当前结构针对 **2026-12-15 热更后的《饥困荒野》1.30.1.0**：

- `GameApp` RVA：`0x7411ba8`，旧版回退 `0x7412ad8`
- `WorldPrefabManager` RVA：`0x73a2aa0`，旧版回退 `0x73a39d0`

桌面端 RVA 配置位于 `desktop/lib/live-session.cjs` 与 `desktop/lib/world-prefabs.cjs`；手机 PWA 采集配置位于 `mobile/config.json`；Android APK 可在应用内设置。游戏热更后如果类名或字段校验失败，需要根据新版本重新确认这些地址。

## 只读与数据边界

本工具不修改游戏文件，不向游戏进程写入，不注入，不 Hook，不附加调试器，不调用 GM，不自动操作游戏。实时采集只使用设备已有的 Root 权限执行只读 `/proc` 内存和资源读取。桌面端保存的地图与设置只写入本机项目目录；PWA 数据保存在浏览器 IndexedDB；Android 独立版数据保存在应用内部存储。

《饥困荒野》的游戏名称、图像和素材版权归原权利人所有。本项目仅用于本地地图查看。
