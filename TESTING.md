# 伙伴工作台 v0.3.1 周报、导航与滚轮保护验证

2026-12-30 基于 D3 受审提交 `306f8aa5`，使用 Node.js 24.13.1、Playwright CLI 0.1.27 和 Chrome 159.0.8154.113 在隔离实例复测。下文文件均位于 `output/playwright/polish-c/`，其中 `baseline/` 为修改前的滚轮失败样本。前两轮证据在同级的 `recheck-r1/` 和 `recheck-r2/`。运行产物不纳入 Git。

| 检查 | 实测结果 | 证据文件 |
| --- | --- | --- |
| 模型 | 17/17 通过，含必寄样品名、旧记录补填与退回、负责人变更、阶段门槛及备份 | `model.tap` |
| API | 65/65 通过，含寄样字段校验、拒绝写入后日志及版本不变、身份、权限和冲突保护 | `api-acceptance.log` |
| 启动器 | 旧端口变量与 `HOST`、`PORT` 路径均通过。局域网地址登录、读取和退出返回 200，角色体验返回 403 | `launcher-smoke.json` |
| 浏览器 | 登录页冒烟通过，116/116 项通过，含跨浏览器共享、冲突保留输入、寄样、推进、交付、验收、退回、导出、换队和阶段草稿 | `smoke.json`、`browser-acceptance.json`、`ui-*.png` |
| 周报与导航 | 41/41 通过，含跨年周、三份 A4 PDF、六次跨工具新标签跳转、跨队清理、只读打印和会话变化拦截 | `browser-report.json`、`weekly-*.pdf` |
| 抽屉专项 | 6/6 次滚轮、6/6 次末行返回、6/6 次折叠字段纠错、3/3 次多字段定位、18/18 次数量边界通过，无控制台错误或页面异常 | `browser-drawer.json`、`*-return-*.png`、`*-invalid-*.png` |
| 本地预览 | 运行 `node server.mjs` 后访问 <http://127.0.0.1:5408/>。匿名 GET 首页、index.html、CSS、两份 JS 和 robots.txt，逐字节对照新提交，HTML 按服务端逻辑替换 VERSION | `live-5408.json` |

## 第二阶段实测

**A4 周报。** 将搜索结果筛为空，在阶段设置留下草稿，再点击「打印合作周报」。验证调用一次 `window.print()`，重新读取本队已保存的资料，过滤器和草稿仍在。2026-12-28 至 2027-01-03 的示例中，六个阶段当前人数为 1、1、2、2、1、1，累计到该阶段及以后为 8、7、6、4、2、1。寄样中 2 位，待验收 1 位，按下一步截止日期排序。另测已改名阶段、空清单、长字段及字符转义。

自动化拦截打印调用以免打开系统对话框，另用 Chrome 的打印引擎按 CSS 纸张规格生成 PDF。A 队桌面和 B 队 390×568 各一页，含 17 条寄样记录的长清单两页，续页重复表头。用 Poppler 渲染逐页核对，另用 pypdf 核对文字与尺寸。四页均为 594.96 × 841.92 pt 纵向 A4。见 `weekly-{alpha,beta,long}.pdf`、`weekly-*.png`、`weekly-*.txt` 和 `pdf-geometry.json`。未使用实体打印机。

匿名打印为空白，退出清空周报。打印视图只显示周报，核对临时登录码、Cookie 值、CSRF 令牌、编辑按钮、内部备注、原始交付网址和阶段草稿均未出现。只读成员可以打印，写权限不变。模拟其他标签更换身份后，原页面点击打印会清空旧数据并返回登录页。

**跨工具导航。** 分别以 `127.0.0.1` 和 `localhost` 登录，点击门户 5400、P072 5402、P071 5401。六次在新标签打开相同主机的目标根路径，未带查询参数、来源页或 opener。目标请求由 Playwright 在本地拦截，只测导航，未调用下游业务或验证其服务可用性。

**数量滚轮。** 在 390×568、390×844、1440×960 中将指针放在已获焦的数量框内。原版滚动 −120 将 `1.1` 变为 `2`，反向滚动 +120 也会误减整数。修复后六次均保留原值和焦点，抽屉正文滚动对应的 120 像素。小数折叠后保存仍被拒绝，手动输入整数及键盘上下键可用，实际写入值与输入相符。对照 `baseline/browser-drawer.json` 与 `browser-drawer.json` 的 `wheel`、`invalid`。

## D2 回归

**回顶后立刻关闭。** 从列表顶部滚到底，390×568 用 A 队、390×844 用 B 队，首个滚轮增量分别为 +4700、+5000。触摸末行 Rin Objects 详情箭头，在抽屉正文滚动 +4600 再 −4600，回顶即触摸关闭或按 Escape。关闭后只读取原按钮位置，等待页面连续 10 帧不再位移，再断言文档有焦点、原按钮获焦、完整可见且中心可命中。

自动化另测到顶后追加 −4600 再按 Escape。共 6 次通过，新增顶栏后短屏和常规手机的背景页 scrollY 分别稳定在 2128 和 1800。上一轮 Ego Lite 对照记录在 `../recheck-r2/ego-scroll.json`。

**折叠后保存。** 在 390×568、390×844、1440×960 编辑 Juno Studio，分别填入数量 `1.1`、内容链接 `bad-link`，收起对应分组再保存。修复前 6 次均报 `not focusable`。修复后按表单顺序检查约束，展开分组、显示错误、定位首个无效字段，保留输入，未发出 PUT，回读团队状态不变。改正后每次只保存一次，版本加一，回读与输入相符。

三个尺寸另测同时收起空数量和 FTP 链接，依次定位数量、链接，检查 `aria-invalid` 和 `aria-describedby`，改正后提示清除。桌面还以 Tab 后保存、Enter 提交、点击失焦后保存三种方式检查 `0.9 / 1 / 1.1 / 99.9 / 100 / 100.1`，只有 1 和 100 允许写入。

## 首轮五项回归

1. 从新建抽屉名称输入框连续按两次 Shift+Tab，焦点经过关闭按钮回到保存按钮。Tab 再回到关闭按钮。修改后按 Escape，确认框在取消和确认之间双向循环。另测编辑、只读、退出确认、取消放弃及保存重绘后的焦点。
2. 搜索 `no-results-qa`，用点击或触摸及 Enter 分别清空空结果区筛选，列表恢复，焦点回到搜索框。见 `*-clear-focus.png`。
3. 勾选需要寄样后，新建和编辑都拒绝缺失、空串和纯空白样品名。重现 Juno Studio 制作阶段清空样品名，重新读取仍为原值。旧库中缺名记录可读、可退回补填，不能继续推进或完成。见 `recheck-sample.png`。
4. A 队只读体验提示出现后退出，并在五秒内于同一页面登录 B 队，验证提示内容和显示状态均已清空，草稿没有跨队。见 `recheck-team-switch.png`。
5. 阶段名草稿只保留在当前页面。切到只读时仅显示已保存的阶段名，切回管理员或刷新共享资料后恢复草稿。其他成员修改同一字段时，刷新后保存需确认覆盖。主动退出时可取消以保留草稿。见 `recheck-draft.png`。

## 盲审四档及原脚本的额外视口

| CSS 视口 | 输入 | 布局检查 | 焦点检查 | 小于 44×44 | 横向溢出 | console error | pageerror |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 390×844 | 触摸 | 17/17 | 32/32 | 0 | 0 | 0 | 0 |
| 390×568 | 触摸 | 17/17 | 32/32 | 0 | 0 | 0 | 0 |
| 1440×960 | 鼠标 | 17/17 | 32/32 | 0 | 0 | 0 | 0 |
| 1920×1080 | 鼠标 | 17/17 | 32/32 | 0 | 0 | 0 | 0 |
| 1440×1000 | 鼠标 | 17/17 | 32/32 | 0 | 0 | 0 | 0 |

详见 `browser-viewports.json` 和 `<宽>x<高>-{login,workspace,drawer,confirm,clear-focus}.png`。85 次布局检查共测量 2,795 个控件样本，含重复状态、新增顶栏和最长字段。160 次焦点检查含点击抽屉和确认框标题后按 Tab 或 Shift+Tab。每次等两帧后断言文档有焦点、活动元素就是预期控件、控件四边均在视口内且中心命中自身或其子元素。

五档视口和抽屉专项从导航前开始监听全部控制台错误和页面异常，不过滤状态码。独立的浏览器业务回归刻意制造 409 版本冲突和 401 会话失效，本轮 Chrome 日志记录了预期的 409。局域网验证通过本机网卡地址完成，未实测另一台设备。手机尺寸使用浏览器触摸模拟，滚动使用滚轮，未使用实体手机、纯手指惯性滑动或读屏器。

## 复现

在项目根目录运行。浏览器脚本默认使用本机已缓存的 `@playwright/cli` 和 macOS 的 Google Chrome。如 CLI 位于其他路径，设置 `PLAYWRIGHT_CLI_PATH` 指向其 `playwright-cli.js`。下列命令为复测新建独立目录。

```sh
set -eo pipefail
export CREATOR_TEST_RUN="polish-c-$(date +%s)"
D="$PWD/output/playwright/$CREATOR_TEST_RUN"
mkdir -p "$D"
node --test --test-reporter=tap tests/model.test.cjs | tee "$D/model.tap"
node tests/api-acceptance.mjs "$PWD/server.mjs" "$PWD/output/api-$CREATOR_TEST_RUN.sqlite" | tee "$D/api-acceptance.log"
node tests/launcher-smoke.mjs
node tests/browser-harness.mjs --smoke
node tests/browser-harness.mjs
node tests/browser-harness.mjs --viewports
node tests/browser-harness.mjs --drawer
node tests/browser-harness.mjs --report
```

API 和浏览器测试各自使用新建的测试库及随机端口。启动器测试把必要文件复制到 `output/` 下的临时目录，退出后删除该目录。若没有私有 IPv4 地址，启动器报告会标出跳过的局域网检查。正常运行服务时另按 [README.md](README.md) 验证本机预览。
