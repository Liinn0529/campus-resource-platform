# Change Handoff — Role 1 (Member 1 / M1 Occupancy)

验收日期：2026-12-15。M1 本轮收尾已完成真实验证，可提交成员分支供非作者审阅；主干整合和组内审批仍需负责人处理。

- Requirement IDs: REQ-M1-016, REQ-API-004, REQ-API-005, REQ-API-006, REQ-PH-008
- Branch / Commit SHA: `feature/member-01-occupancy`；初次验证基线 `6eeb4473e1e021d838702b5d1a416ba84591bc62` 加本轮 diff；容器元数据正确标记为该 SHA 加 `-dirty`，没有冒充发布版本。最终提交以 Git 历史为准。
- Files Created / Modified / Moved:
  - M1 `application.yml`、`compose.yaml` 中 reservation-service 环境段、`.env.example` 的 M1 配置段：接入 `CAMPUS_CORS_ORIGINS`，保留本机四个默认 Origin；两个业务开关继续默认 false。
  - M1 `RuntimeEndpointsTest.java`：新增实际 HTTP CORS 预检测试，配置两个云端域名后逐一验证允许，验证陌生域名和被替换的 localhost 默认域名拒绝；不改变生产权限逻辑。
  - `成员一演示.cmd` → `scripts/demo/member01/run-demo.cmd`。
  - `scripts/start-member01-demo.ps1` → `scripts/demo/member01/start-member01-demo.ps1`。
  - `scripts/member01-demo/` → `scripts/demo/member01/app/`。
  - 修正 CMD 入口、PowerShell 项目根定位 `../../..`、Python ROOT `parents[4]`。
  - 更新 README 的演示入口、`docs/review/member-01-demo.md` 和 Windows runbook；交接与 PR 草稿见本目录。
- Business Invariants Preserved (INV-01 ~ INV-05):
  - 未改变 room_gate 事务锁、来源三元键、半开区间、Clock、签到/违约原子事务。
  - 已释放来源重放、相邻区间、并发互斥、来源精确释放由既有真实 PG/HTTP 测试及实际容器冒烟验证。
  - 未修改既有 Flyway SQL、其他成员业务源码、统一前端和 CI 配置。
- AI Assistance & Human Verification Notes:
  - AI 完成配置、目录归档、根路径修复和自动验证；识别出仅移动文件会导致 Python/PowerShell 寻根失败并同步修正。
  - 人工独立复现尚未发生，不能把 AI 执行测试写成“人工已验证”。
  - reviewer 重点复核 RELEASED 同参重放保持原记录、异参 409、释放只影响本来源、错误签到码不写状态。
  - 本轮没有新增房间占用过去时刻校验；过期来源策略遵循既有冻结契约，不宣称修复过此规则。
- Tests Actually Run (exact command, exit code, pass/fail count):
  - 运行位置：用户既有 SSH Linux 主机的独立临时目录；本机 WSL 不可用，未上传本机 `.env`，远端生成独立测试凭据。
  - `sh scripts/test-backend.sh`：exit 0，**175 tests，0 failures，0 errors，0 skipped**。D=51、M1=69、M2=29、M3=26。Java21/Maven 容器、真实 PostgreSQL Testcontainers、真实跨服务 HTTP；新增 CORS 用例在 M1 RuntimeEndpointsTest 的 6 项中。
  - `COMPOSE_PROJECT_NAME=campus-member01-dsz67okh WEB_PORT=28181 DOCKER_BUILDKIT=1 sh scripts/build.sh web`：exit 0，锁定依赖安装、Vue 类型检查和生产构建通过。
  - 相同环境下 `sh scripts/dev-up.sh`：exit 0，七个真实容器 healthy，只发布回环网关端口。
  - `COMPOSE_PROJECT_NAME=campus-member01-dsz67okh WEB_PORT=28181 /home/zlp/miniconda3/bin/python3.12 scripts/smoke-member-01.py --url http://127.0.0.1:28181 --expected-commit 6eeb4473e1e021d838702b5d1a416ba84591bc62-dirty --restart`：exit 0。四服务版本一致、内部接口不公开、M1 重启保留原占用、重复释放/重放、维修占用与精确释放全部通过。
  - 搬迁后的演示服务器实际启动，读取 HTML 与 nonce，并经真实 API 完成课堂占房→重放→释放→维修占房→旧课堂来源释放→维修释放：exit 0；最终可用性恢复。
  - 完整 OpenAPI：`.local/qa/Scripts/python.exe -c "import json; from openapi_spec_validator import validate; validate(json.load(open('contracts/openapi/reservation.v1.json', encoding='utf-8'))); print('reservation.v1.json OK')"`：exit 0。
  - `git diff HEAD --check`、Python 语法/搬迁导入、PowerShell 语法、YAML/路由/本地引用、既有迁移不变检查：exit 0。
  - `python .local/check_secrets.py`：exit 0，交付文件未包含本机私有环境中的凭据值。
  - 三项定向变异：结果见下表。每项分别移除单个生产守卫，在真实测试中出现预期断言失败（exit 1），之后恢复原始源码。
  - 恢复后 `sh scripts/test-backend.sh -pl services/reservation-service -Dtest=TimeRulesTest,RoomBlockTest,ReservationLifecycleTest,RuntimeEndpointsTest`：exit 0，37 tests，0 failures/errors/skipped。
  - 已按 Git 暂存内容的 SHA256（统一 Git 换行规则）核对远端验证快照与本机待提交文件一致；未改变的三个业务守卫文件与基线完全相同。
- Tests Not Run (reason):
  - Windows CMD/PowerShell 经本机 WSL 启动容器：WSL 仍挂起，已检查入口路径和 PowerShell 语法，并在 Linux 实跑搬迁后的 Python 演示。
  - 全组 7-job CI、统一前端 E2E 和集成 D V5 审计闭环：不属于本轮 M1 收尾，主干和对应成员分支尚未整合；不宣称 CI 已通过。
- Ready for PR Review By: Member 3, Member 4。文档中的 PR #9 是计划序号，实际编号由 GitHub 分配；本轮提交成员分支，不直接合并 main。
- Suggested Commit Message: `fix: prepare member1 occupancy integration [REQ-M1-016] [REQ-API-004]`

## 三项定向变异证据

每次只在临时测试 checkout 修改一个守卫，执行下方命令，随后按原始内容恢复；这些变异未进入交付源码。

| 目标与临时变异 | 实际命令（均以 `sh scripts/test-backend.sh -pl services/reservation-service` 开头） | 实际结果 |
|---|---|---|
| `TimeRules` 最大时长条件替换为 `false` | `-Dtest=TimeRulesTest` | 4 tests，1 failure，0 errors；应抛 ApiFailure 却没有抛出；exit 1，KILLED |
| `RoomBlockController` 的 `blocks.conflict(...)` 条件替换为 `false` | `-Dtest=RoomBlockTest#maintenanceOpenIntervalConflictsWithExistingBookingsAndRestoresAvailability` | 1 test，1 failure，0 errors；应 409 却返回 201；exit 1，KILLED |
| `LifecycleService` 的 `!platform.verifyCheckinCode(...)` 条件替换为 `false` | `-Dtest=ReservationLifecycleTest#validatesTheActualDCodeForTheBookingsRoomAndRejectsWrongValuesWithoutWriting` | 1 test，1 failure，0 errors；应 422 却返回 200；exit 1，KILLED |

三项均 KILLED（3/3），不是全组变异矩阵通过。正常源码的全量验证为上面的 175 项通过；变异后的源码已恢复，最终提交文件已比对验证快照，恢复后的 37 项回归全部通过。

## 集成前置条件与后续

- `git fetch origin --prune` 成功；远端 main 仍为 `93b598afb6fdb28170482901b9170a1b043c66e5`，只有初始化提交，且是 member1 分支祖先。负责人尚需将 Phase 0–7 合入 main；没有用旧缓存冒充完成主干集成。
- `M1_COMPLETION_ENABLED` 等待政策确认；`M1_AUDIT_DISPATCH_ENABLED` 等待成员二 D 白名单包含 COMPLETED 后开启并真实联调。当前默认 false，不宣称已送达 D。
- README 虽未列入专项书允许目录表，但任务 1.2 明确要求更新演示路径，本轮仅新增入口链接。
- 后续成员一需核对成员三释放回执的 id/status 匹配，以及成员二审计白名单与前端 409 处理；未以 AI 自动评论代替非作者人工审阅。
- 用户已明确授权验证后提交并推送 member1 分支。此次操作不包含 main 合并和对外 Review 评论。
