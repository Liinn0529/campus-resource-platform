# PR 草稿：M1 占用集成收尾与演示归档

建议标题：`fix: prepare M1 occupancy integration [REQ-M1-016] [REQ-API-004]`
目标：`feature/member-01-occupancy` → `main`。保持草稿，等待负责人合入 Phase 0–7 和 Member 3/4 非作者审阅。

## 变更与需求

M1 CORS 白名单此前写死为本机地址，云端 Origin 无法配置。现在通过 CAMPUS_CORS_ORIGINS 配置，并增加实际 HTTP 测试验证两个自定义域名允许、陌生域名及被替换的本机默认域名拒绝。

独立演示归档到 scripts/demo/member01，修复 CMD 相对入口、PowerShell 与 Python 的仓库根目录计算，更新使用说明。保留两个业务开关默认 false，不修改既有业务状态机、API 路由及 Flyway。

关联需求：REQ-M1-016、REQ-API-004、REQ-API-005、REQ-API-006、REQ-PH-008。

## AI 辅助与人工核验

AI 按 M1 范围完成修改，发现直接移动目录会使 Python/PowerShell 寻根失败并修正。自动核查已释放来源不复活、异参冲突和精确释放；实际执行真实 PG/HTTP 测试及三项定向变异。人工独立复现/修正记录由 reviewer 如实填写，当前尚未发生。

## 验证

初始验证基线：6eeb4473e1e021d838702b5d1a416ba84591bc62 加本轮 diff；初次构建元数据正确标记 -dirty。

- Linux 独立测试环境 `sh scripts/test-backend.sh`：exit 0，175 tests，0 failures/errors/skipped；D=51、M1=69、M2=29、M3=26。
- `sh scripts/build.sh web` 和 `sh scripts/dev-up.sh`：exit 0，前端生产构建与七容器健康通过。
- `scripts/smoke-member-01.py --restart`：exit 0，四服务 SHA 一致、M1 重启恢复、占房互斥、幂等重放、来源精确释放通过。
- 搬迁后的演示服务器真实执行课堂/维修占房与释放闭环：exit 0。
- 三项 M1 定向变异全部 KILLED，错误由明确业务断言捕获；源码已还原，37 项相关回归重新执行全部通过，验证快照与待提交内容一致。
- 完整 OpenAPI、路径/语法/配置、git diff --check 和凭据扫描通过。

完整命令、用例数与边界见 [本轮交接](member-01-handoff.md)。本机 WSL 仍不可用，全部容器验收在既有 Linux SSH 主机完成；CI 和全组集成尚未通过主干验收。

## 人工审阅

- [ ] reviewer 已复核目录边界和冻结契约
- [ ] reviewer 独立复现真实 PG、并发、签到与审计相关用例
- [ ] reviewer 核查 RELEASED 重放不复活、异参 409 和仅本来源释放
- [ ] 负责人完成 Phase 0–7 主干合入及 CI/全组集成门禁
- [ ] Member 3 或 Member 4 非作者审阅通过

## 未完成与后续

当前 main 仍仅初始化提交，需先由负责人整合基线。正常完成政策、D V5 审计白名单和全组前端联调继续由对应 Owner 确认；不默认开启开关。本次仅提交 member1 分支，未合并 main。
