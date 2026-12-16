# 诊断用的数据库启动适配

仅用于 2026-12-15 本机实验，记录数据库启动方法与实际执行范围。团队正常构建应使用默认 Testcontainers。以下片段仅为实验记录，不能直接替换生产部署或 CI 测试基座。

四服务浏览器场景直接运行成员原版可执行 JAR，使用独立的 PostgreSQL 16.4 集群。Java 测试在另一集群按随机名建库。对每份分支副本，仅改变共享测试基座中 newContainer 的实现。原测试调用、断言、业务逻辑与 Flyway 迁移均保留。QA_PY 和 QA_DB 分别指向本机 Python 和本次独立实验程序。fresh 操作创建 qa_ 加 16 位随机十六进制的新库，以项目的 010-service-databases.sh 中的授权语句建立四个 schema 和隔离权限。每次实验使用新的库，服务回环互联。测试库没有连接云端或共用开发库。

```java
    public static PostgreSQLContainer<?> newContainer() {
        class LocalDb extends PostgreSQLContainer<LocalDb> {
            LocalDb() { super("postgres:16-alpine"); }
            private String url;
            @Override public synchronized void start() {
                if (url != null) return;
                try {
                    String name = "qa_" + java.util.UUID.randomUUID().toString().replace("-", "").substring(0,16);
                    Process setup = new ProcessBuilder(System.getenv("QA_PY"), "-B", System.getenv("QA_DB"), "fresh", name)
                            .inheritIO().start();
                    if (setup.waitFor() != 0) throw new IllegalStateException("PG setup failed");
                    url = "jdbc:postgresql://127.0.0.1:28449/" + name;
                } catch (Exception ex) { throw new IllegalStateException(ex); }
            }
            @Override public String getJdbcUrl() { if (url == null) throw new IllegalStateException(); return url; }
            @Override public void stop() { /* Dedicated cluster stopped by lab runner */ }
        }
        return new LocalDb();
    }
```

## 四服务诊断记录

D 模块来自 54addbf，M1 来自 a9604fe，M2/M3 来自 e9c6577。临时目录还保留了成员三的 Member03Database。使用同样的 JDK 21 与 Maven 3.9.11，在各自新目录执行 mvn -o -B -ntp -fae verify，gitCommit 使用主干基线加 -dirty 表示组合测试。该值不代表一个已提交的集成版本。

| 测试子进程的 M1 配置 | 结果 | 证据 |
|---|---|---|
| 两项必需配置未随子进程启动传入 | 无法解析 M1_CLASSROOM_TOKEN，M1 未健康，不能当作业务断言命中 | ClassroomApiTestSupport 与 MaintenanceApiTestSupport 启动时清理 M1_ 变量，未补两项 |
| 两项均为不对应任何已知客户端的独立测试值 | 返回 401，旧断言期望 403，217 项通过、2 项失败 | [逐类清单](retest.json) |
| 仅针对旧拒绝用例，让两个本机测试客户端分别被识别为非请求来源的另一个模块 | 返回 403，219 项通过。只证明此特定错误来源场景 | [逐类清单](scope-control.json) |
| 四个独立 JAR 配置真实匹配的测试身份，浏览器走本机网关 | 两级审批占用、返工、验收释放等正常链路连续三轮通过 | [第三轮记录](browser-third.txt) |

第一次组合测试缺少成员三的共享辅助类，添加后重跑。另一次 Windows 增量构建无法重命名旧 JAR，已用独立干净目录重跑。以上两种构建失败均没有计作变异检出。归档不含数据库口令、完整测试环境或 Maven 原始输出。
