# YUM ToDo Creator

[English](README.en.md)

把通知文字、聊天截图和课程表变成 Microsoft To Do 待办。分析后可核对标题、地点、截止时间与原文，确认后再批量写入。星图展示截止最早的五条未完成任务。

## 快速开始

需要 Node.js 22.17 或更高版本。项目包含 uni-app 网页和安卓前端，后端使用 Node.js 内置 SQLite。

```sh
npm ci
npm run api
```

首次启动会在终端提示选择模型厂商，并填写 **完整请求地址、视觉模型 ID、API Key、微软应用 Client ID**。密钥输入时不回显，配置保存到项目根目录的 `todo.conf`。已配置时直接启动。切换模型或轮换密钥可运行 `npm run configure`，保存后重启后端。

另开终端运行 `npm run dev:h5`，打开终端显示的网址。开发服务器默认把 `/api/` 转发到本机 8787。点击右上角「星云」连接微软账号，再从下方「凝聚行星」导入材料。有微软账号的正式部署建议启用 `server.requireLogin`。

## 模型接入

| 选项 | 接入方式 |
| --- | --- |
| OpenAI、DeepSeek、Gemini | 对应厂商的图文 Chat Completions 接口 |
| Anthropic | 原生 Messages 接口 |
| 自定义 | 接受 `image_url` Base64 数据 URL 的 OpenAI 兼容 Chat Completions 服务 |

请选择支持图片输入的模型 ID。自定义兼容服务默认通过提示词要求 JSON；如果厂商支持 JSON 模式，可在配置内启用 `model.jsonMode`。仅提供其他协议、鉴权或不接受内联图片的服务，需要在 [model.mjs](model.mjs) 增加适配或接入兼容网关。文本与截图会发送到你配置的模型服务。各厂商的图片格式与请求大小限制以其接口为准。

## 微软 To Do

**访问别人部署的网站**时，你只需用自己的微软账号登录并授权。网站共用部署者注册的微软应用，每位用户的待办会写入自己的 To Do。访客无需注册应用或填写 Client ID。

**自行部署**时，由部署者注册一次 Microsoft Entra 应用，并把「应用程序（客户端）ID」填入配置向导或 `todo.conf` 的 `microsoft.clientId`。独立部署建议使用自己的应用注册。

1. 如果希望个人账号和其他组织的工作或学校账号都能登录，选择「任何组织目录中的帐户和个人 Microsoft 帐户」。单租户应用仅供该组织中的账号和已加入的来宾使用。工作或学校账号能否授权还取决于组织策略。[微软支持的帐户类型](https://learn.microsoft.com/entra/identity-platform/v2-supported-account-types)
2. 在应用注册中启用公共客户端流，并添加 Microsoft Graph **委托权限** `Tasks.ReadWrite`。设备码登录无需客户端密钥。
3. 启动后端，在网页的「星云」中登录授权。后端会自动刷新令牌，授权数据保存在 `server.database` 指定的 SQLite 文件中。

## 构建与部署

- **网页**运行 `npm run build:h5`，将 `dist/build/h5` 发布到静态站点。
- **安卓**通过 HBuilderX 分配自己的 DCloud AppID，构建时将 `VITE_API_BASE` 设置为手机能访问的 HTTPS 服务地址，再通过 HBuilderX 打包签名。 `npm run build:app` 生成 App 资源。
- **后端**部署 `server.mjs`、`model.mjs` 和 `config.mjs`。首次用交互终端运行 `node config.mjs`，之后用 `node server.mjs` 启动。配置示例见 [todo.conf.example](todo.conf.example)，服务器也可通过 `TODO_CONFIG_PATH` 指定独立的配置文件路径。修改配置后重启。
- **反向代理**将网页站点的 `/api/` 原路径转发到 `127.0.0.1:8787`。公开部署时将 `server.webOrigin` 设为网页的 HTTPS 源并启用 `server.requireLogin`。用 `GET /api/health` 检查连通。

`todo.conf` 含明文密钥，SQLite 含授权令牌。两者都留在服务器私有目录，避免放入网页目录或 Git。运行服务的用户需能读配置并写数据库。升级时保留两者即可保留账号连接。

许可证为 [MIT](LICENSE)。
