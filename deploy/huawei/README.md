# 华为云部署入口

适用范围为 REQ-OPS-002 至 014。应用由 GitHub Actions 构建并推到 SWR，ECS 只拉取镜像。CodeArts 镜像仓库和构建任务可用于复核。二者运行记录应分别保存。

## 主机准备

1. 测试和生产使用独立的 Ubuntu 24.04 ECS、RDS 实例或隔离数据库、凭据和证书。在同一台机器上两套网关会争用 443。域名解析到 EIP，业务入口只开放 TCP 443。管理连接仅经批准的私网或受控来源，RDS 仅允许应用侧私网访问。执行部署的 runner 必须能通过已批准的网络到达 ECS，不为 CI 放开全网 SSH。
2. 在已批准的专用主机上以管理员执行 `sudo bash deploy/huawei/bootstrap-ecs.sh campusdeploy`。先创建专用账号 campusdeploy。脚本安装 Docker 和 Compose，并授予此账号 Docker 组权限，该权限等同于主机管理能力。重新登录，执行 `docker compose version` 和 `docker info`。只授予 ECS 拉取本项目 SWR 镜像的能力，按组织的受控流程配置和轮换登录凭据。网关还需要能拉取 nginx:stable-alpine。
3. 由数据库负责人参照 [本地权限模型](../postgres/010-service-databases.sh) 在 RDS 建立 platform、reservation、classroom、maintenance 四个 schema。每个 schema 由对应的 *_migrator 持有，*_app 仅有业务权限。不要对已有 RDS 直接运行初始化脚本。验证四组独立凭据、跨 schema 拒绝、备份可恢复和 RDS DNS 与证书匹配。
4. 使用部署账号在项目根执行下列命令，已有配置不可覆盖。生产环境将 staging 换为 production。

```bash
set -eu
umask 077
root=/opt/campus-resource-platform/staging
test ! -e "$root/.env"
install -m 600 deploy/huawei/env.example "$root/.env"
```

通过获准的密钥渠道填充全部空值。PUBLIC_URL 使用单行裸值，例如 `https://staging.example.org`，无路径、尾斜杠或引号。RDS_HOST 为私网 DNS，RDS_DATABASE 为数据库名。CERT_DIR 为 ECS 绝对路径，含 RDS 的 ca.crt 和网关的 fullchain.pem、privkey.pem。仅授予对应容器用户读取各自挂载文件的权限。不要将密钥、含密配置或展开后的 Compose 输出提交到 Git。cloud 配置不启用 local seed。成员一、二的审计链路联调通过后再启用 M1_AUDIT_DISPATCH_ENABLED。

## 运行入口

- `images.sh` 默认为本地构建。只有传入 push 才上传镜像。
- `ship.sh` 供 Actions 使用，按运行编号创建独立目录，校验 SSH 主机身份并传输受版本管理的部署文件。
- `bash deploy/huawei/deploy.sh staging "$RELEASE_TAG" "$SHA" "$IMAGE_PREFIX" "$OPERATOR" "$BUNDLE"` 用于复核已传输且尚未运行的新包。BUNDLE 格式为运行编号-尝试次数。生产只能在审批后由发布工作流执行。
- `bash deploy/huawei/healthcheck.sh "$PUBLIC_URL" "$SHA"` 只读检查服务版本和入口边界。
- `bash deploy/huawei/rollback.sh staging v0.1.0` 只接受该环境历史中成功的版本。回滚前先完成[发布手册](../../docs/runbooks/release.md)的兼容性检查。
