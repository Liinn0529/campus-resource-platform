# Role4 测试有效性报告

**2026-12-15 · 校园资源服务平台 · 本机多分支联调**

本次针对七条业务规则进行了真实缺陷注入。七项均由指定测试检出，恢复后 86 次测试全部通过。另做的教室自批单点变异未触发失败，因为事务内还有第二次检查。结论限定在下列版本和实验条件。**尚未取得同一个合并提交的 Testcontainers、GitHub Actions 或云端多机验收结果。**

## 一、用什么代码做实验

| 验证对象 | GitHub 快照 | 实际用途 |
|---|---|---|
| D 与 Web | [54addbf](https://github.com/Liinn0529/campus-resource-platform/commit/54addbf3c0e47f2213fa7227642c27fbe1cb474a) | 改密失效、审计来源及前端 |
| M1 | [a9604fe](https://github.com/Liinn0529/campus-resource-platform/commit/a9604fe4ecee21f3687c926feb142987bc5d1ee0) | 时长、整房冲突、签到 |
| M2 与 M3 | [e9c6577](https://github.com/Liinn0529/campus-resource-platform/commit/e9c65772883c7d26c2c124bbc5edff7a00ff2c40) | 两级审批和维修派单 |
| 升级前环境 | [cf265a7](https://github.com/Liinn0529/campus-resource-platform/commit/cf265a7ca2ea2e6b7807a1acdc762f2beaff0e34) | Phase 7 初始化与停写快照 |

核查时 `main` 为 `93b598afb6fdb28170482901b9170a1b043c66e5`，只有 README。每个变异使用对应成员的快照及其配套服务，四服务浏览器环境则分别取上表对应版本运行。两类实验用途不同。业务源码均取自 GitHub。三个分支共 781 个原有跟踪文件已分别与 Git blob 哈希逐一比对一致。每份 JSON 保留完整提交号、源文件 SHA-256、精确替换前后文本、行号、测试名、断言差异、命令与退出码。

Windows 电脑上没有 Docker。运行环境为 JDK 21.0.2、Maven 3.9.11、PostgreSQL 16.4、Python 3.13、Node 24.15、pnpm 11.25。只在临时目录中适配了测试数据库的启动方式，每个测试基座申请独立的真实 PostgreSQL 数据库，沿用项目初始化 SQL、Flyway 与应用角色。构建号加 `-dirty`。未替换业务实现或删除断言。正式 QA 分支保留 Testcontainers 默认方式。[本机适配和组合实验记录](evidence/local-postgres.md)保留了临时启动方法。部分原有边界单测使用 HTTP 响应夹具，跨服务业务结论另由四个真实服务的浏览器验收支持。

## 二、七个实验和一个对照

每次都先在新副本上跑原版，确认指定方法存在、没有跳过或错误。变异后检查本轮 Maven Surefire XML，核对具体测试、断言类型和预期差异。最后在 `finally` 恢复原始字节并重测同一批方法。编译失败、环境故障、测试缺失、无关断言或恢复失败记为 `ERROR`。变异后用例全过记为 `SURVIVED`。只有预期断言确实失败、恢复再通过，才记为 `KILLED`。

| 保护规则与证据 | 变异位置及实际操作 | 原版通过 | 变异后断言失败 | 恢复通过 | 实测差异 |
|---|---|---:|---:|---:|---|
| [D 改密失效](evidence/d-rbac.json) | PlatformSecurity 167，移除会话版本比对 | 12 | 2 | 12 | 两项 401 → 200 |
| [D 审计白名单](evidence/d-audit.json) | AuditController 75，仅移除动作条件，保留实体类型判断 | 5 | 2 | 5 | 两项 422 → 201 |
| [M1 最大时长](evidence/m1-time-rules.json) | TimeRules 40，令超时判断恒假 | 17 | 3 | 17 | 两项 422 → 201，另一项缺失 ApiFailure |
| [M1 整房冲突](evidence/m1-room-lock.json) | RoomBlockController 69，跳过冲突判定 | 9 | 3 | 9 | 两项 409 → 201，并发成功数 1 → 2 |
| [M1 签到码](evidence/m1-lifecycle.json) | LifecycleService 51，跳过房间签到码验证 | 18 | 2 | 18 | 422 → 200，503 → 200 |
| [M2 禁止自批](evidence/m2-approval-sync.json) | ClassroomService 101 与 348，分别移除加锁前、事务内两处自批判断 | 14 | 1 | 14 | 应拒绝的审批 403 → 200 |
| [M3 禁止自派](evidence/m3-maintenance-sync.json) | MaintenanceService 82，跳过报修人与受派人相同的检查 | 11 | 1 | 11 | 403 → 409，数据库约束仍拒绝写入 |
| **主实验合计** | **七项均按预期检出** | **86** | **14** | **86** | 每项 Maven 退出码均为 0 → 1 → 0 |

**对照实验。** [只改 ClassroomService 第 101 行](evidence/m2-first.json)时，14 项测试在三轮均通过，运行器返回 1。检查代码可见 `requireStage` 在事务内再次检查申请人。两处都移除后，`ClassroomWorkflowTest` 第 144 行才观察到审批成功。双点实验是对同一规则的组合变异，单点结果单列。本次选择的七条规则不能代表整个系统的缺陷检出率。

**现场演示。** [快速实验的原始结果](evidence/m1-unit.json)只运行 `TimeRulesTest`。测试先验证 4 小时预约在上限 4 小时时允许，再把配置上限设为 3 小时，要求同一预约被拒绝。去掉上限判断后，第 50 行没有收到预期异常。原版 4 项通过，变异后 1 项失败，恢复后 4 项通过。该演示未重复计入上表。

## 三、契约、数据库与浏览器验证

- [静态预检](evidence/contracts.txt)涵盖 4 份 OpenAPI 共 59 条路径、37 个审计动作、整房占用 POST 与 DELETE、网关拒绝内部路径的配置。依次在内存中删去 37 个动作，每次均捕获相应缺失，源文件未改变。20 个 QA 脚本自测另计。
- [旧库升级](evidence/migration.txt)在 Phase 7 种子数据上停写，逐表记录 27 张旧表的行数和旧字段数据指纹，再启动新版服务。D、M1、M2、M3 的版本从 4/3/2/2 升至 5/4/3/3，指纹一致。八个角色的权限和跨 schema 拒绝、审计仅追加已验证。原库部分业务表为空，无法据此承诺任意历史业务数据均可迁移。
- [前端单测](evidence/frontend.txt)4 个文件共 32 项通过。加入新 E2E 后 lint、typecheck、test、build 退出码均为 0。Vite 提示大包体积，不影响本次构建。
- [第一次](evidence/browser.txt)、[第二次](evidence/browser-second.txt)及[第三次](evidence/browser-third.txt)使用无头 Edge、本机 18084 端口和四个真实 Java 服务，三次各一个连续业务场景，均通过。验证 20 条路由及访问权限、两名不同审批人、维修返工与释放、375×812 视口预约取消及审计。第一次操作在 [数据库复验](evidence/database.txt) 中对应 1 个 M2、1 个 M3 占用回执。第二次累计 2 个 M2 和 2 个 M3，审计投递累计 4、16、22 条。第三次由本机 Node 入口执行，累计匹配 M2、M3 各三个回执，审计投递累计 6、24、33 条。未用此场景宣称完成真实页面签到。
- 本机转发由仅监听回环地址的临时代理实现。Nginx 仅做静态核查。四服务版本分别与预期提交匹配，不能据此宣称已部署同版云环境。

## 四、组合回归发现的阻塞

在独立临时目录按 D、M1、M2、M3 的归属组合服务，保留成员三的工作流测试和 `Member03Database`，采用 Role4 的迁移版本预期。以下是不同测试配置下的诊断，未替团队合并任何分支。

1. 直接使用成员三的测试启动器时，它会清除 M1 环境变量，但未给新版 M1 子进程提供 `M1_CLASSROOM_TOKEN` 和 `M1_MAINTENANCE_TOKEN`。M1 启动失败。应由成员一与成员三统一两份 ApiTestSupport。
2. [未识别的测试身份](evidence/retest.json)使 M1 能启动但返回 401。219 项中通过 217 项，原来的 `ClassroomWorkflowTest:131` 和 `MaintenanceWorkflowTest:95` 均预期 403，Maven 返回 1。这个结果是独立的诊断场景。
3. [有效但与来源模块不符的测试身份](evidence/scope-control.json)使 M1 正确返回 403。该对照场景四模块各通过 56、69、49、45 项，合计 219，Maven 返回 0。配置仅用于隔离的拒绝用例。**不能将该配置用于正常联调或 CI 全局环境，也不能用这次通过替代默认配置验收。**
4. 建议为拒绝用例显式构造“身份无效”和“来源错配”两种前置条件，正常用例则使用一致凭据。保留成员一的正常占用和冲突测试、成员三的自派与恢复测试，再对合并版执行全量回归。不可将精确断言放宽为任意 4xx。

[JaCoCo 汇总](evidence/coverage.json)来自第 3 组对照。按命中数相加，行覆盖 2217/2418（91.69%），分支覆盖 1228/1742（70.49%）。Windows 中文路径导致运行数据落在编码异常的目录，核对文件头和对应模块后取回原执行数据，使用同一批编译产物重新生成 XML。归档去除了机器会话标识。覆盖率只描述这套测试执行了哪些代码。

## 五、复验命令和协作

集成仓库使用 Java 21、Maven 3.9、Docker、Python 3.11+、openapi-spec-validator 及项目锁定的 Node、pnpm。先核对 [浏览器环境要求](integrated-e2e.md)，准备独立测试栈。预检、快速演示和完整验收是不同入口。

```bash
# 仅核对三个快照的契约。参数依次为成员一、二、三的源码根目录
# 先确保本地 Git 已拉取第一节列出的三个提交
(
  set -eo pipefail
  snapshots=$(mktemp -d)
  for pair in member1:a9604fe4ecee21f3687c926feb142987bc5d1ee0 member2:54addbf3c0e47f2213fa7227642c27fbe1cb474a member3:e9c65772883c7d26c2c124bbc5edff7a00ff2c40; do
    mkdir "$snapshots/${pair%%:*}"
    git archive "${pair#*:}" | tar -x -C "$snapshots/${pair%%:*}"
  done
  bash scripts/test-all.sh --preflight "$snapshots/member1" "$snapshots/member2" "$snapshots/member3"
)

# 集成后，测试当前仓库。独立单测不计入完整矩阵
SHA=$(git rev-parse HEAD)
python3 scripts/run-mutation-matrix.py --target m1-time-rules --git-commit "$SHA" --unit-only --output-json target/quick.json
python3 scripts/run-mutation-matrix.py --target m2-approval-sync --git-commit "$SHA" --output-json target/m2.json
# 预期这个额外对照存活时退出码为 1，单独运行
python3 scripts/run-mutation-matrix.py --target m2-approval-sync --m2-first-only --git-commit "$SHA" --output-json target/m2-first.json
```

集成前的本机实验按[数据库启动记录](evidence/local-postgres.md)建立隔离副本。运行器参数是 `--source-root <副本> --git-commit <对应成员完整SHA> --local-postgres --target <目标> --output-json <结果文件>`。`--local-postgres` 只标明适配来源。合并版应使用默认 Testcontainers 环境。

```bash
bash scripts/test-all.sh --core
# 仅可指向专用本机环境，前端和数据库检查须对应同一 Compose 项目
RUN_INTEGRATED_E2E=1 bash scripts/test-all.sh --full
```

本次已执行 `--preflight`，退出 0。主干未集成且本机缺少 Docker，`--core` 和 `--full` 尚无完整通过记录。组长审核后更新 REQ-TEST-001～012 的实际证据，尤其保留 REQ-TEST-003、007、012 未完成部分。独立审查意见见 [协作移交](role4-handoff.md)。
