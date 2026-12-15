# 成员一 Windows / WSL 开发

项目位于`C:\Users\DELL\campus-member-01`，WSL为Ubuntu-20.04。Docker Engine和Compose安装在WSL中，Windows终端直接运行docker可能仍找不到命令。

从PowerShell进入项目并执行测试：

```powershell
wsl -d Ubuntu-20.04
```

然后在WSL终端运行：

```sh
cd /mnt/c/Users/DELL/campus-member-01
docker version
docker compose version
./scripts/test-backend.sh
```

测试脚本用Maven 3.9.11/Java21容器，与Windows全局Java无关；WSL另安装Java21用于排查。Docker Hub直连超时时，本机使用镜像代理下载对应原标签，再标记为脚本所需标签。此为本机网络设置，不修改项目镜像来源。Maven缓存卷中的本地settings将依赖仓库映射到Maven Central，避免依赖声明中的额外snapshot仓库拖慢解析。

启动本地环境时保持隔离项目名：

```sh
export COMPOSE_PROJECT_NAME=campus-member-01
./scripts/dev-up.sh
docker compose ps
```

首次init-env生成私有`.env`，不要上传或截图其中密码/token；默认访问`http://127.0.0.1:18080/`。现有前端仅状态页，成员一功能主要通过API和测试演示，不能称为完整业务Web。不要使用`down -v`清理保留业务历史的卷。

正常完成/审计投递开关默认false；审核与依赖满足后在私有`.env`设置对应true，并重建容器配置。只改.env而不重建容器不会更新已有进程。关闭审计发送时事件仍持久积累，不能宣称已送达D。

Git提交上传需要本人GitHub登录和该仓库写权限；本机身份未配置时应使用本人真实身份，不复制仓库作者身份。


## 本机历史构建记录（本轮改用远端 Linux 验收）

此前本机七个容器曾启动，地址`http://127.0.0.1:18080/`。WSL后台保活进程PID记在本机`.local/wsl-keepalive.pid`；停止演示时先在WSL执行`COMPOSE_PROJECT_NAME=campus-member-01 docker compose stop`，再核对并关闭该PID的wsl进程。不要关闭其他人的WSL任务或清空数据库卷。

本机前端Dockerfile下载pnpm受网络影响；已用独立Node24.22.1完成锁定安装、lint、类型检查、测试与build，再用该dist和原Nginx配置构建前端运行镜像。此路径的本机文件在`.local/web-image/`，不上传依赖或产物。已有镜像可用`COMPOSE_PROJECT_NAME=campus-member-01 docker compose up -d --no-build --wait`再次启动。网络正常时仍可使用原dev-up流程完整重建；BuildKit需`export DOCKER_BUILDKIT=1`。

使用Python3.9运行新增容器验收（系统python3仍为3.8，不修改系统解释器）：

```sh
export COMPOSE_PROJECT_NAME=campus-member-01
python3.9 scripts/smoke-member-01.py --expected-commit <health/info中的实际构建版本> --restart
```

`--restart`只重启当前Compose项目M1，验证持久来源；不在多人共用运行环境随意执行。本脚本保留测试来源的已释放历史，不清库。历史构建版本为`cf265a7ca2ea2e6b7807a1acdc762f2beaff0e34-dirty`；正式提交后重建应使用新版本，不能把dirty称为已发布commit。

## 演示入口与云端配置

双击 `scripts/demo/member01/run-demo.cmd`；启动脚本位于同目录，演示页面与服务器位于 `scripts/demo/member01/app/`。启动器从自身路径定位仓库根目录，可从其他工作目录启动。

M1 通过 `CAMPUS_CORS_ORIGINS` 接收逗号分隔的 Origin 白名单，默认保留本机 18080/5173 地址。云端设置精确的协议、主机、端口，并重新创建 reservation-service 容器；该变量目前只在 M1 配置中接入，其他服务由对应成员处理。不要使用通配符。

`M1_COMPLETION_ENABLED` 和 `M1_AUDIT_DISPATCH_ENABLED` 默认仍为 false。前者等待政策确认，后者等待 D 审计动作白名单包含 COMPLETED 后再联调开启。

## 不使用 WSL 的真实验收

2026-12-15 已在既有 SSH Linux 主机使用独立测试 checkout 完成验证，Windows 不需要安装 Docker/Java21。Maven/Java21 和 PostgreSQL 都在远端容器内运行。不得上传本机 `.env`；远端 `scripts/init-env.sh` 生成独立凭据。

在有 Docker 与 Compose 的 Linux 主机检出成员一分支后运行：

```sh
export COMPOSE_PROJECT_NAME=campus-member01-validation
export WEB_PORT=28181
export DOCKER_BUILDKIT=1
sh scripts/test-backend.sh
sh scripts/dev-up.sh
# 若工作树有修改，构建 SHA 应加 -dirty；以 /status/reservation/info 的真实值为准。
python3.12 scripts/smoke-member-01.py --url http://127.0.0.1:28181 --expected-commit <actual-build-sha> --restart
```

Python 须为 3.9 或以上，系统 Python3.8 缺 zoneinfo，不能运行该冒烟脚本。Docker Hub 直连受限时，可由操作者下载相同标签并 retag；不要改项目镜像来源、业务源码或关闭真实测试。

远端演示时在远端私有 `.env` 将 WEB_PORT 设为实际网关端口，再执行 `python3.12 scripts/demo/member01/app/server.py --port 28182`。Windows 可通过 `ssh -N -L 28182:127.0.0.1:28182 <host>` 建立隧道，浏览器打开 `http://127.0.0.1:28182/`（本地端口与远端演示端口一致，满足 Host 校验）。Windows 双击 CMD 启动器仍使用原 WSL 路径；远端方式直接运行上述 Python 入口。

验收完用相同 COMPOSE_PROJECT_NAME 执行 `docker compose stop` 停止自己的测试服务，保留数据卷；不要停止其他项目或使用 down -v。
