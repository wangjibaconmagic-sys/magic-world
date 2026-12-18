# MEMORY · 长期铁律 / 关键事实

> 只放事故级规则、关键坐标、身份 ID 和硬约定，保持简短。
> 最后更新：2026-12-15

## 铁律

1. 先看后改：用户说"看一下/列单/核对"只读；明确说上架/改/部署/删除才动手。
2. 正式数据库 `/opt/magic-world/data/magic-world.sqlite` **不用于专项测试**；测试用 `/tmp/opencode/*.sqlite` + 127.0.0.1:8001（本地 node 全路径 `/home/aiwork/.local/node/bin/node`），测完杀临时进程。
3. 改代码前备份到 `backups/<主题>-<时间>/`；改后 `node --check`；部署 = scp → `chown magic:magic` → `systemctl restart magic-world` → 回读健康检查/首页/线上资源。
4. 密钥/恢复码/管理密钥/祭坛 OpenRouter key 不输出、不进仓库；生产 `run/oracle.env` 权限 600；仓库 `.gitignore` 排除 data/logs/run/backups/node_modules/*.sqlite。
5. 不编造人名/ID/文案；查不到留占位并说明。
6. 时间用 Asia/Shanghai；提问只在会影响执行结果时问，定版不擅动。
7. GitHub 公开仓 `wangjibaconmagic-sys/magic-world`（构建密钥只存 Secrets，不进仓库）：贡献者发素材包或走分支，**只有 `main` 可部署**，由维护者统一合并上线。
8. 线上入口统一 IP `http://107.174.42.43:8000/`；域名 `40dashou.baconmagic.cn` 页面自动 `location.replace` 到 IP 并携带 `#migrate=<deviceToken>`，IP 页读取后写 `localStorage.mw_device_token_v1` 并清 hash。微信号称拦截域名，故 IP 为唯一分发入口。

## 生产环境（Bacon-2）

- IP：`107.174.42.43`（RackNerd KVM，Ubuntu 26.04，3 核 Xeon Gold 6152，3.8GB 内存，57GB 磁盘）
- SSH：`ssh -i ~/.ssh/magic_migrate_ed25519 root@107.174.42.43`
- 目录：`/opt/magic-world`；用户 `magic`；systemd 单元 `magic-world`（`Environment=HOST=0.0.0.0 PORT=8000 MAGIC_DB_PATH=/opt/magic-world/data/magic-world.sqlite PUBLIC_URL=https://40dashou.baconmagic.cn/`）
- Caddy：`/etc/caddy/Caddyfile` 把 `40dashou.baconmagic.cn` 反代 `127.0.0.1:8000`；防火墙 ufw 开 22/80/443/8000
- 监控：Beszel hub 在 1 号机 `198.44.7.20:8090`，Bacon-2 上 `beszel-agent` active
- 安卓分发：生产机 `/opt/magic-world/app.apk`（路由 `/app.apk`）；构建走 GitHub Actions `Build BPCC APK`，签名密钥只存 GitHub Secrets（`BPCC_KEYSTORE_B64`/`BPCC_STORE_PASS`/`BPCC_KEY_PASS`，别名 `bpcc`，**keystore 双密码必须一致**否则 apksigner 解不开 PKCS12），仓库不落密钥；本地无 Java/SDK 不在本地打包，CI 构建后用 `gh run download` 取包托管。
- 本地工具：`node` 不在 PATH，用 `/home/aiwork/.local/node/bin/node`；`rsync`/`scp`/`ssh`；本机无 sudo，浏览器测试依赖 playwright 缓存在 `~/.cache/ms-playwright`，缺系统库时从 apt 下载解压到 `/tmp/opencode/libs/root` 用 `LD_LIBRARY_PATH` 运行

## 身份与配置 ID

- 寿星（胖虎本人）：`大寿本寿小云朵朵`，identityId `ad1ca52a-4fdc-44c6-b308-8b295bc63fc1`（`BIRTHDAY_PLAYER_ID` 已填）
- 旺仔秋秋糖（法考目标，女）：`e7f91303-f860-4f3d-9a72-6ce80455e847`
- 魔法小兔（女）：`8606d80c-7614-4f9d-b5dc-7718ef68466d`
- 主持人玩家名单 `BIRTHDAY_HOST_IDS = []`（NPC 世安不算玩家权限）
- 活动 ID：`panghu40-20261218`；日程 2026-12-18 19:00 签到 / 20:00 合演 / 20:08 补入（PR #1 定版）

## 关键坐标

- 世界半径 360；一环路半径 112–120；四条放射路通菜市场(东南)/农场(南)/草甸(西)/后山(西北)；祭坛 `(125,-125)`；野外机场 `(0,-190)`（航站楼主楼 x±105,z -161..-219，指廊到 z -251，登机桥到 z -271，起飞跑道本地 z=-126/世界 -316，降落跑道本地 z=-148/世界 -338，停车场世界 `(52,-144)`）；后山松林小祠 `(-175,-110)`、守山人白翁 `(-175,-108)`
- 首都机场 P3 停车楼：世界坐标 x 44..92，z -152..-114（本地 z38..76）；落客环线本地 x -30..20,z32..64；观景台本地 (118,-114) 即世界 (118,-304)；机场地标 (0,-150) r28；新增 NPC 问询员(-12,-154)、引导员(34,-151)
- 昼夜系统：真实北京时间（Asia/Shanghai），天空 Canvas 8×256 + 太阳/月亮/星空/主光配色；`scene.userData.dayGlowMats` 控制发光件白天压暗；车辆位置存 SQLite `vehicle_state`；救护车归位点 (41,66.5,rot=π/2)，Lily nuse-1/Lucy nurse-2 接力追车，NPC 驾驶 id 前缀 `npc:`
- 真车 CC0 模型（Mint / gltfpack，2-6k 面，WebP 纹理）：`media/airport/car-sedan/hatch/suv/van/pickup/ambulance.glb`；`car-ambulance` 是 van 白色改纹理版；停车场按车型 InstancedMesh，5 次绘制
- 出生点 `(0,28)`、喷泉 `(0,0)`；城堡门口 `(0,-58)`；研讨会内厅半径 11
- 救护车（可驾驶）停在医院雨棚下 `(41,66.5)`；奥莱街：培根魔术 `(0,69)`、服饰 `(-15,69)`、造梦工厂 `(13.5,69)`、医院 `(41,69)`（宽12 高9.5）；停车位在北侧
- 旮旯剧场门口 `(-36.6,42.5)`（外观已扩建 18×33.1×6.1 整栋，后角约 `(-72.2,39.5)`）；菜市场采购摊 蔬菜 `(120,86)` 肉 `(128,93)` 蛋糕 `(136,99)`
- 庆典已外迁：舞台安全区锚点 `(-130,-28)`（台体绘制中心 `(-132,-28)`），胖虎 `(-126,-28)`；烤架 `(-142.5,-28)`；后场供串桌 `(-140.3,-24.4)`；后台化妆镜台 `(-143,-36)`。原西纵路 `(-146,42)→(-168,-104)` 保留不改；支路在 `(-82,0)` 接入东西大道。
- 婚庆主持世安 `(-141.9,-36)`；筹备 NPC：气球 `(-136,-17)`、音响 `(-147,-37.5)`、蛋糕 `(-134,-39)`、红毯 `(-113,-23)`、礼物 `(-144.5,-20)`、清洁 `(-139,-40)`
- 青岛魔术聚会广场独立在 `(-174,-3)`（半径约 9 米地垫）：看板 `(-183.2,-3)`、啤酒箱 `(-181.3,2.1)`、灯塔 `(-182.3,-7.7)`、海鸥桩 `(-180.3,-5.9)/(-179.6,-0.4)`；8 名爱好者（男女各 4）：鲍叔 `(-176.5,0.2)` 小岚 `(-172.5,0.8)` 阿涛 `(-168.5,-5.5)` 大勇 `(-177.5,-5)` 梅姐 `(-178.6,2.2)` 阿青 `(-169.6,1.6)` 老曲 `(-180,-6.5)` 小曼 `(-172.8,-6.8)`；入口支路止于广场东缘 `(-165,-3)`
- 大厅三区：图书馆阅览台 `(8.6,0)`；吧台 `(-9.3,0)`（点酒范围 4.5）；剧场门 `(4.5,-10.6)`（交互范围 4.5）
- 外圈缓丘 `OUTER_HILLS`：[[85,-110,18,2.3],[115,-70,14,1.8],[-95,-95,20,2.6],[-120,-60,15,2.0],[-95,95,19,2.4],[-60,120,15,1.9],[70,135,17,2.2],[120,40,14,1.7]]
- 医院护士 Lily `(38.5,64.8)`、Lucy `(41.5,64.8)`；`modelKind: nurseLily/nurseLucy`
- BPCC 印厂（东区，用户定版：独立厂区 + 一步到位含生产链）：门脸朝西 x=88、厂房 x88–98 / z16–32（原料棚 `(84.5,18.5)`、印刷机 `(84.5,29.5)`、厂长 `(83.5,24)`）；自产扑克：领料（纸/墨，存档 `bpcc_json`）→ 印刷（冷却 20s，金边 25%/夜光 5%）→ 卖回厂长（10/80/250 金），成品不外售。厂名 `BPCC Bacon Playing Card Company`，NPC 用职称名（印厂厂长/印制师傅，未编造人名）。

## 测试与脚本

- 启动临时服：`cd ~/magic-world && rm -f /tmp/opencode/x.sqlite*; MAGIC_DB_PATH=/tmp/opencode/x.sqlite HOST=127.0.0.1 PORT=8001 /home/aiwork/.local/node/bin/node server/server.js >/tmp/opencode/x.log 2>&1 &`
- WS 测试脚本在 `tests/*.cjs`（多数需临时库、临时 token）；常用回归：`tests/ws-smoke.cjs`（登录/死亡/商店）、`tests/birthday40.cjs`（四幕/终场）、`tests/bpcc-print.cjs`（印厂链路），均走 local-world 临时服 8001。新建人物后可得身份，测完 `kill $(ss -ltnp | grep ':8001' | grep -oE 'pid=[0-9]+' | cut -d= -f2)`
- 语法检查：`node --check server/server.js`；`art.js` 为 ESM（复制为 .mjs 后 `node --check`）；`index.html` 提取 `<script type="module">` 检查
- 模型工厂验证：用无全局 `THREE` 的 node + three 检查各 `make*Creature()` 构造与 bbox；浏览器实测可用 playwright + 下载的 libs `LD_LIBRARY_PATH=/tmp/opencode/libs/root/usr/lib/x86_64-linux-gnu`
- 测试要点：新建角色默认 hp 按职业、`invite` 需在库里补；任务/牌灵用例需 seed 临时库字段；建议查 `tests/` 旧脚本模式

## 指针

- 知识地图 → `../00_知识索引.md`
- 当前状态 → `../10_CURRENT.md`
- 历史过程 → `YYYY-MM-DD.md`
