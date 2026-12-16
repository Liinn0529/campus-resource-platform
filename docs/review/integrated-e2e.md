# Role4 跨模块浏览器验收

入口为 [integrated-cross-module.spec.ts](../../apps/web/e2e/integrated-cross-module.spec.ts)。默认跳过。只有设置 `RUN_INTEGRATED_E2E=1` 才会登录并写入业务数据。`--list`、跳过、类型检查与前端单测均不能证明此流程通过。

## 运行前

请使用专用的本机 PostgreSQL 测试库、四个实际服务和包含工作流的 Web 前端。网关应支持前端路径刷新，转发 `/api/v1/` 以及四个服务的 `/status/…/health` 和 `/status/…/info`。仅成员二的验收环境缺少完整 M2/M3，无法完成本用例。

- 网关默认为 `http://127.0.0.1:18084`。如改用其他隔离端口，在启动前设置 `ROLE4_E2E_ORIGIN`，并给四服务设置完全相同的 `CAMPUS_CORS_ORIGINS`。只允许 `http://127.0.0.1` 的非特权端口，排除共享开发端口 18080、5173、5174。专用端口本身不能证明后端数据库隔离，启动前须检查转发目标和使用的数据库。
- D 使用 `local` 配置及项目原有的 `demo_admin`、`demo_student_01`。测试进程从环境变量或仓库私有 `.env` 读取 `DEV_SEED_PASSWORD`。M1 需要 `M1_AUDIT_DISPATCH_ENABLED=true`。保持 M2/M3 的占用同步与审计调度开启，各服务的内部凭据需要匹配。
- 每次运行通过真实管理接口新建一栋楼、两间各含两个座位的教室、两名仅获 A 教室范围的审批人、一名物业主管和一名维修人员。测试保留申请、报修、预约及审计历史，失败时还可能保留未结束的业务。测试不会删除数据、修改原有角色权限或扩充 seed。请勿将端口转发到共享库或生产环境。
- 按项目版本使用 Node.js 24.15+ 的 24 系列、pnpm 11.25.0，在仓库根目录执行 `pnpm install --frozen-lockfile`。Windows 使用本机 Edge，其他平台需先运行 `pnpm --filter @campus/web exec playwright install chromium`。

## 本机已启动独立环境时

在仓库根目录执行以下 PowerShell 命令。`--config=e2e` 让该用例直接访问集成网关，避免启动默认的 5173 前端开发服务器。用于核对版本的首页必须显示四张健康卡片和完整 Git SHA。

```powershell
$env:RUN_INTEGRATED_E2E = '1'
try {
    pnpm --filter @campus/web exec playwright test --config=e2e integrated-cross-module.spec.ts --workers=1 --reporter=list
    if ($LASTEXITCODE -ne 0) { throw "Playwright 验收失败，退出码 $LASTEXITCODE" }
} finally {
    Remove-Item Env:RUN_INTEGRATED_E2E -ErrorAction SilentlyContinue
}
```

默认要求四个服务显示相同的完整 SHA。若尚未合并，可在运行前将 `ROLE4_EXPECTED_SHAS` 设为包含 `platform`、`reservation`、`classroom`、`maintenance` 四个键的 JSON 对象，键值取自各服务实际构建使用的 Git 提交号。用例将逐项核对，并打印多分支联调标记。不要从待测页面复制预期值。正式同版验收前应清除该变量。`-dirty` 代表存在未提交修改。多分支联调、带未提交修改的构建或一次本地通过，都无法单独证明主干已合并、已经上云或多台电脑访问同一发布版本。

## 已合并完整代码时的 Compose 启动示例

在仓库根目录的 Git Bash 或 Bash 执行。以下示例单独指定 Compose 项目与本机端口，适用于项目的 `compose.yaml` 已包含四服务、M1 的两个占用凭据、前端和网关的情况。前述本地服务已经运行时请跳过本段。

```bash
set -eu
bash scripts/init-env.sh
export COMPOSE_PROJECT_NAME=campus-role4-e2e
export WEB_PORT=18084
export GIT_COMMIT="$(git rev-parse HEAD)"
if [ -n "$(git status --porcelain)" ]; then export GIT_COMMIT="${GIT_COMMIT}-dirty"; fi
export BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker compose -p campus-role4-e2e -f compose.yaml -f - up -d --build --wait --wait-timeout 240 <<'YAML'
services:
  platform-service:
    environment:
      CAMPUS_CORS_ORIGINS: http://127.0.0.1:18084
  reservation-service:
    environment:
      CAMPUS_CORS_ORIGINS: http://127.0.0.1:18084
      M1_AUDIT_DISPATCH_ENABLED: "true"
  classroom-service:
    environment:
      CAMPUS_CORS_ORIGINS: http://127.0.0.1:18084
  maintenance-service:
    environment:
      CAMPUS_CORS_ORIGINS: http://127.0.0.1:18084
YAML
RUN_INTEGRATED_E2E=1 pnpm --filter @campus/web exec playwright test --config=e2e integrated-cross-module.spec.ts --workers=1 --reporter=list
```

运行完整入口时沿用相同的 COMPOSE_PROJECT_NAME，默认值为 campus-role4-e2e。请确保浏览器网关与数据库指向同一专用项目。仅对以上专用环境，结束时运行 `docker compose -p campus-role4-e2e -f compose.yaml stop` 即可停止容器并保留数据卷。复跑使用同一卷时会生成另一批独立编号。

## 演示与判读

这是一个连续场景，Playwright 汇总为一条测试。任意步骤失败，后续步骤都应记作未验证。每次后台同步最多等待 90 秒，整条场景最多 10 分钟。

| 检查 | 可观察证据 |
| --- | --- |
| 访问与授权 | 登录页、6 个学生页面、7 个管理页面、6 个工作流页面均直达并刷新，动态路由使用真实编号。另查匿名跳转、学生越权、未知页面 404 及学生读取审计接口返回 403。 |
| A 教室审批 | 学生用公开 API 提交申请，两名审批人通过页面依次批准。确认两步审批人的身份和占用编号。原可选的两张座位同时禁用，强行提交同一时段预约返回 `409 RESERVATION_TIME_CONFLICT`。 |
| B 教室维修 | 学生用公开 API 报修。主管在页面派单，维修人员开始、完工，学生拒收后进入第二个周期，原占用保持。再次完工并通过验收后，等待 `COMPLETED`，核对工单占用编号未变，B 恢复可约，A 仍被阻断。 |
| 移动端 | 375×812 视口下在 B 教室同一时间段实际下单，核对 `201`、座位、时间和状态，取消后在历史页按本次编号核对。学生再取消 A 申请，核对对应占用编号及座位恢复。 |
| 跨模块审计 | 管理员在 `/admin/audit` 按本轮目标编号、来源、动作验证 D 创建房间、M1 创建预约、M2 和 M3 各自确认释放。页面不应回显本轮教室用途和报修正文。 |

若报 `SYNC_FAILED` 或长时间处于待同步，请查看错误码、M1 与 M2/M3 的凭据配对、任务调度和 HTTP 连接。审计超时先核对 M1 投递开关、D 动作白名单和目标编号。报告保留执行时的分支、完整 SHA、命令、退出码与失败步骤，避免附带密码、请求头、会话、未脱敏的调试文件或业务正文。
