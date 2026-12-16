# Role4 集成交接与待复核事项

**2026-12-16 · Ekk101 · 质量保证与独立验收**

分支 `feature/member-04-qa-mutation` 基于 `main@93b598afb6fdb28170482901b9170a1b043c66e5`。本次只提交 QA 变更。业务代码和流水线由相应成员提交，下面的实验结果按实际测试的分支版本记录。

关联 REQ-TEST-001～012、REQ-ETH-001～004/006/007、REQ-SEC-002/003/011/012。

- `scripts/check-contracts.py` 验证 OpenAPI、审计白名单、占用客户端和网关配置。`tests/qa` 包含脚本自检与逐项删除白名单动作的反例。
- `scripts/run-mutation-matrix.py` 在临时源码副本中验证七条业务规则。每项保存真实断言位置、提交号和恢复结果。
- `scripts/check-database.py` 保留旧阶段入口，新增集成档、停写升级指纹和本机隔离库验证。`tests/java/.../DatabaseTestSupport.java` 校验 D/M1/M2/M3 的 V5/V4/V3/V3，区分不同来源的测试身份。
- `apps/web/e2e/integrated-cross-module.spec.ts` 用真实浏览器和 HTTP 接口验证审批、维修、预约与审计。`scripts/test-all.sh` 提供预检、核心和完整三种模式。
- 详见 [测试有效性与证据](test-effectiveness.md)、[浏览器验收](integrated-e2e.md) 及 [伦理记录](../ethics/ETHICS_LOG.md)。

**验证范围。** 跨分支契约通过，37 个故意漏配的动作均被检出。7 个主变异均被检出，另一个 M2 单点对照存活。迁移与权限检查通过，三次 Edge 场景通过。四服务组合测试的默认启动配置有缺失，已另行验证错误身份场景。正式同一 SHA、Docker、CI 和跨电脑访问均待复验。

**AI 与人工分工。** AI 辅助梳理规则、生成测试、执行命令并核对报告。人需要读懂并确认变异前后行为、核对未通过项、处理分支冲突、决定合并和审批。AI 未代为批准。真实失败不得删除或改成无条件放行。

**请求审查。** 请组长核对边界、集成基线与未决伦理事项，请成员五核对命令、退出码、报告路径与流水线阻断逻辑，请成员一和三先确定 M2/M3 测试身份及拒绝场景。

## 合入注意事项

12 月 16 日核查时，主干只有 README。业务分支合入后，以下三个同路径文件可能出现新增冲突。请由组长和相关成员逐项对照，保留既有逻辑和历史记录。

1. `scripts/check-database.py` 需保留已集成的旧命令和其他成员新增检查，再加入本次校验。
2. `tests/java/cn/campus/resource/testing/DatabaseTestSupport.java` 需核对迁移期望与 M1 内部测试凭据。保留成员三的 `Member03Database.java`。其他成员的 `services/*/src/test` 测试启动器仍需其本人处理。
3. `docs/ethics/ETHICS_LOG.md` 已汇总三个快照的不同记录，最终合入时按日期比对，保留其他人后来新增的内容。

本分支不修改各服务生产代码、前端业务页面、发布 SQL、部署配置、GitHub Actions 或需求追踪表。组长可在追踪表追加对应证据链接，未复验项保留 PARTIAL。

## 各分支复核记录

以下是对指定版本的复核，尚未作为 GitHub 正式评审提交。分支若有变化，请重新核对提交号并复测。

### 成员一 · [PR #9](https://github.com/Liinn0529/campus-resource-platform/pull/9)

已核对 `a9604fe4ecee21f3687c926feb142987bc5d1ee0`。在独立 PostgreSQL 测试副本运行 `m1-time-rules`、`m1-room-lock`、`m1-lifecycle`，三个脚本退出码均 0。禁用冲突判断后并发成功数从 1 变成 2。第一次浏览器实测，维修占用编号 2 已释放时，教室占用编号 1 仍有效，取消后才释放。请与成员三一起保留正常占用与冲突用例，明确 M1 对无有效身份返回 401、来源错配返回 403 的约定，并在集成配置中确认审计投递开关。

### 给成员二

已核对 `54addbf3c0e47f2213fa7227642c27fbe1cb474a`。`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 均退出 0，32 项前端测试通过。`d-rbac` 和 `d-audit` 的运行器退出 0。当前 37 个生产者动作均已覆盖，原分工快照中的旧缺口不能当作现存缺陷。学生直接访问审计接口返回 403。生产构建存在体积警告，请评估路由拆包。另按成员五的全仓空白检查复测，[`workflow-entry-review.test.ts` 第 53 行](https://github.com/Liinn0529/campus-resource-platform/blob/54addbf3c0e47f2213fa7227642c27fbe1cb474a/apps/web/tests/workflow-entry-review.test.ts#L53)文件末尾多一个空行，`git -c core.whitespace=trailing-space diff --check` 对该文件报 `new blank line at EOF`。请成员二在合入前清理。审批人与工单人员只应读到职责所需字段。

### 给成员三

已核对 `e9c65772883c7d26c2c124bbc5edff7a00ff2c40`。`m2-approval-sync` 和 `m3-maintenance-sync` 主实验均退出 0。`--m2-first-only` 返回 1，符合事务内再次拦截的对照预期。浏览器已验证两人审批、拒收返工、验收恢复和审计。组合回归发现两份 ApiTestSupport 清除 M1 环境变量后未补两个新凭据。请按 [报告第四节](test-effectiveness.md) 分开构造 401 和 403，用具备正常身份的测试验证真正占用。保留 `eligibleReporterCannotBeAssignedToTheirOwnTicket`，否则 M3 变异验收会报测试缺失。默认启动失败未关闭。

### 成员五和组长 · [PR #11](https://github.com/Liinn0529/campus-resource-platform/pull/11)

已核对 [流水线配置](https://github.com/Liinn0529/campus-resource-platform/blob/b03936f66f2bf3e8f104a352b92186750de8e013/.github/workflows/ci.yml) 和 [Actions 运行 49703770666](https://github.com/Liinn0529/campus-resource-platform/actions/runs/49703770666)。构建与测试、提交规范和静态检查通过。契约检查、七项变异任务及质量门禁失败，后续发布未执行。该提交中缺少 `scripts/check-contracts.py` 和 `scripts/run-mutation-matrix.py`，没有七份变异报告，无法据此判断业务测试能否检出缺陷。

1. 现有流水线已安装 `openapi-spec-validator`，七个目标与脚本接口一致，质量门禁也已依赖变异任务。整合业务和 QA 后，建议在契约任务中增加 `python3 -B -m unittest discover -s tests/qa` 和 `python3 -B tests/qa/test_contracts_actions.py`。
2. 四服务迁移全部合入后，将数据库检查从 `--phase7` 的 V4/V3/V2/V2 切到 `--integrated` 的 V5/V4/V3/V3。另在隔离环境运行[完整浏览器验收](integrated-e2e.md)，核对业务回执。
3. 每个任务按实际检出的提交号运行一个目标，归档 `mutation-reports/<目标>.json`。建议为变异报告上传设置 `if-no-files-found: error`。缺失报告、主变异存活或环境错误均应阻止部署。M2 单点对照单独执行。
4. 复跑后记录提交号、Actions 链接、七份报告和实际审核结论。部署到测试环境后，在两台电脑分别核对四个 `/status/<服务>/info`，与发布提交号比对。PR 合并提交与分支提交可能不同。

```bash
python3 scripts/run-mutation-matrix.py --target "$TARGET" --git-commit "$(git rev-parse HEAD)" --output-json "mutation-reports/$TARGET.json"
```
