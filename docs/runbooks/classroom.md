# 课堂演示与六机复验

先用干净的仓库副本执行 `bash scripts/rehearse.sh`。首次需要 Docker Compose、Git、Python 3 和联网构建。容器就绪后访问 [状态](http://127.0.0.1:18084/) 和 [登录](http://127.0.0.1:18084/login)。本地私有 .env 中的 DEV_SEED_PASSWORD 只用于本机演示，不得投屏或上传。演示后用 `bash scripts/rehearse.sh stop` 保留卷。

1. 两个浏览器配置文件分别用 demo_student_01 和 demo_student_02 登录，打开 /student/rooms，选相同房间、同一未来整点和空座。甲确认预约，乙刷新核对不可选。甲在 /student/reservations 取消，乙刷新确认可约。甲在 /student/history 查看取消记录。
2. 教室申请入口 /student/classroom-applications，审批 /approvals。报修入口 /student/repairs，维修 /maintenance。管理员 demo_admin 在 /admin/audit 查审计。不同角色只显示其授权功能。默认五个账号缺少完整二审和主管角色，不要假装可以审批全流程。
3. 在隔离环境运行 `bash scripts/rehearse.sh e2e` 会新增专用账号及业务记录，自动执行两级审批、维修返工、验收、预约、审计和数据库回执检查。禁止对共享库运行。上次成功结果见 [main](https://github.com/Liinn0529/campus-resource-platform/actions/runs/49736174045/job/153213665426)。
4. 云部署先按 release.md 配置仓库变量、Secrets、staging 及 ECS。私有环境开启审计投递并由管理员创建专用账号。部署记录提供 HTTPS 根地址及完整 SHA。六人各在本机执行以下命令，将 A 分别换成 A 至 F，保留实际输出和时间。失败不要填通过。

```bash
python3 scripts/demo-receipt.py "$PUBLIC_URL" "$SHA" A > receipt-A.json
```

回执只证明网关、身份边界、版本和健康状态。六台设备必须在同一轮、同一 HTTPS 地址、同一 SHA 复核同一对象。A 预约，B 至 E 同时查时段可用性变化，F 以授权身份核对审计。A 取消后再次核对。仅记录对象编号、前后状态和复核人，不共享账号、口令或个人数据。不要将六个本机回环地址计为共享测试。

## 独立复核

成员四在 PR 的 Files changed 检查失败与取消是否继续阻断发布。成员五核对注册表前置条件与 staging 授权。分别运行 `python3 deploy/huawei/test_delivery.py`（需 PyYAML）并记录当前 SHA、命令、退出码、具体意见和复测。仅本人填写 Approve 或 Request changes。

## AI 交互记录

本轮要求为补足部署跳过、CI 失败到修复和演示入口。AI 对照 main 成功日志发现发布未执行，先提交依赖测试 3a7cb54，[运行失败](https://github.com/Liinn0529/campus-resource-platform/actions/runs/49739554768)。修复仅将 PR 标题检查移到步骤，所有事件保留敏感文件检查，显式要求前置任务成功，并在登录前检查 SWR 配置。该测试验证工作流结构，实际发布仍需配置后用主干推送验证。人工审阅结论待补。
