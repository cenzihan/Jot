# Jot Campus 软件源码 · 公网版

Jot Campus 是面向大学生的日志与日程智能体。它结合课表、校园公告与个人目标安排时间，支持自然语言修改日程，行动完成后自动生成日志。

| 目录 | 内容 |
| --- | --- |
| `desktop/` | Electron 桌面应用、校园功能、图标与字体、运行脚本和当前测试 |
| `public-web/` | 公网评委网页、校园业务逻辑、Node.js 部署入口和 Dockerfile |

## Windows 桌面版

进入 `desktop/`，执行 `npm ci` 安装依赖、`npm start` 运行、`npm test` 验证，运行 `npm run package` 可构建 Windows x64 程序。校园操作说明见 [校园版使用说明](desktop/docs/校园版使用说明.md)。

## 公网评委网页

进入 `public-web/`，执行 `npm ci`、`node build.mjs` 和 `node check-worker.mjs` 可构建并验证服务逻辑。Dockerfile 从此目录的源码构建容器。部署参数见 [公网部署说明](public-web/部署说明.md)。

两端保留各自的运行入口和依赖锁文件。网页域名、评委邀请码及模型密钥由部署环境配置。
