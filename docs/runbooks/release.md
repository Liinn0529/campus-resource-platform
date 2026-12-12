# 校园资源平台交付与回滚

覆盖 REQ-OPS-002 至 REQ-OPS-014。首选 SWR、ECS、私网 PostgreSQL 和 HTTPS。两套环境分别按[主机初始化说明](../../deploy/huawei/README.md)准备。可选 CCE 不在本次发布范围。

## 合并前

1. 先将成员 1 至 4 经评审的变更整合至主线。核对 `scripts/check-contracts.py`、`scripts/run-mutation-matrix.py` 和 `scripts/check-database.py`。前两项缺失会使对应任务失败。变异测试参数是 --target、--git-commit、--output-json。数据库基线为 --phase7，整合新迁移后由成员四复核版本断言和业务验收脚本。
2. 使用 JDK 21、Maven 3.9、Node 24、仓库 packageManager 声明的 pnpm、Python 3.12 和可运行 Testcontainers 的 Docker 主机。先执行 `docker info`。CodeArts 默认 Maven 执行机若缺少 Docker，需改用已授权且隔离的执行机。不要跳过测试或向不受信任的 PR 暴露部署机。
3. PR 执行提交规范检查，构建任务执行后端编译警告检查、测试、前端测试和构建、五镜像构建及集成冒烟。构建后并行做契约、静态检查和七项变异。质量门禁检查所有结果，并要求四份 JaCoCo 报告完整、各服务行覆盖率达到 60%。分支覆盖率单列展示。手动触发只验证，不发布。
4. 管理员将“质量门禁”设为 main 必需检查并限制直接推送。先确认正常 PR 通过，再由成员四在独立演示分支制造可恢复的失败。记录失败 run、不可合并状态和修复后的 run。演示 PR 不合并。单条红色 Build 记录不能证明分支保护生效。

## 流水线参数

| 位置 | 名称 | 要求 |
|---|---|---|
| 仓库变量 | SWR_REGISTRY、SWR_NAMESPACE | 前者为区域域名，不带协议。后者为小写组织名 |
| 仓库 Secrets | SWR_USERNAME、SWR_PASSWORD | 仅可推送本项目镜像。SWR 开启发布标签不可覆盖策略 |
| staging 和 production 各自的 Secrets | SSH_HOST、SSH_USER、SSH_KEY、SSH_KNOWN_HOSTS、PUBLIC_URL | 环境独立。主机指纹经独立可信渠道核对，URL 与主机 .env 一致 |
| production 环境保护 | Required reviewers | 启用负责人审批、禁止自审，仅允许受保护的版本标签。未落实前不配置生产密钥、不推送发布标签 |
| ECS 本地 | .env、证书、SWR 拉取凭据 | 仅存于对应主机，按部署账号隔离，文件权限 600 |

## 发布和追溯

main 推送通过检查后以完整 SHA 发布四服务和 Web。生产使用已在 main 历史中的 vX.Y.Z 标签，负责人在 production 审批后才能部署。禁止复用标签。每次确认变更列表、数据库备份、兼容窗口及上一可恢复版本。GitHub runner 与 ECS 均需能访问 HTTPS 域名。

每次传输生成独立目录。主机先加锁，再拉取镜像、核对五个 OCI revision、生成含六个 digest 的 images.yaml，随后 Compose 按摘要启动。服务启动时由各自 Flyway 账号向前迁移。网关健康后，主机及 runner 依次核对公开入口。history.log 记录的是主机侧结果，外部检查以工作流为准。任一侧失败均暂停继续发布。不要并发运行跨模块验收。

每次填写下表。四位版本按 platform / reservation / classroom / maintenance 顺序，由数据库负责人分别使用对应迁移账号查询本 schema 的 flyway_schema_history，按 installed_rank 取最后成功版本。记录真实结果，不能用仓库 SQL 文件数量替代。

| 时间 UTC | 环境 | Tag / SHA | 镜像标签及 images.yaml 位置 | 四个 Flyway 版本 | 操作人 / 审批人 | Run 与变更列表 | 冒烟 / 业务验收 | 回滚 |
|---|---|---|---|---|---|---|---|---|
| 待实测 | | | | | | | | |

## 回滚演练

1. 在隔离 staging 中依次部署两个不同 SHA 的已发布版本，如 v0.1.0、v0.1.1。标签默认走生产审批，演练需使用已发布镜像和对应 SHA 的部署包，通过部署入口明确指定 staging。记录两次成功的 history.log 行、镜像摘要和测试数据。不要为演练触发生产变更。
2. 成员一确认新 schema 可供旧应用使用。遇到不兼容变更，暂停并设计向前修复。数据库负责人在发布前确认快照、保留期和最近一次隔离恢复结果。建议测试保留 7 天，生产保留期由负责人批准。恢复演练仅恢复到隔离实例，复核行数、权限、迁移及核心业务，请成员四签字。
3. 在相同主机执行 `bash deploy/huawei/rollback.sh staging v0.1.0`。脚本按历史包和摘要执行 pull、up、健康检查。省略目标时回到上一个不同的成功版本，最近发布失败则恢复最近成功版本。禁止删卷、清库或执行迁移降级。保留旧镜像、证书和部署包直到回滚窗口结束。
4. 核对首页、四个 SHA 和镜像摘要，成员四复验登录、预约、审批、报修及已有数据。失败联系项目负责人、成员一和数据库负责人，记录时间、运行编号、最后成功版本及脱敏原因。

## 多机验收

六名成员在各自机器执行 `python scripts/smoke-integrated.py --base-url "$PUBLIC_URL" --expected-commit "$SHA"`。确认同一域名、四个 UP、同一完整提交、匿名用户查询 401、内部和管理路径 404、SPA 入口正常。另用浏览器打开首页并截图。入口检查不覆盖登录后的业务流程。

| 设备 | UTC 时间 | Git SHA | 状态页与命令结果 | 证据 |
|---|---|---|---|---|
| 负责人 | | | | |
| 成员一 | | | | |
| 成员二 | | | | |
| 成员三 | | | | |
| 成员四 | | | | |
| 成员五 | | | | |

最后由负责人核对安全组仅公开 HTTPS、RDS 无公网入口、SWR 可拉取、流水线部署成功、服务健康和版本可追溯六项证据。缺一项即保持待验收。
