# Tavo ComfyUI Bridge

这是一个 Windows 桌面中转软件项目骨架，用来连接 Tavo 类 AI 聊天软件和本机 ComfyUI。

## 当前已完成

- Electron 桌面壳
- React 前端管理界面
- Node/Express 后端服务
- Tavo HTTP 生图接口
- ComfyUI `/prompt` 和 `/history` 调用封装
- 多 ComfyUI 工作流导入
- 当前工作流一键切换
- 软件内测试生成按钮
- 生图超时配置
- 任务记录基础结构
- 公网域名：由使用者自行配置，源码不包含任何固定域名
- 默认 ComfyUI 地址：`http://127.0.0.1:8188/`
- 默认安全模式：未手动开启前不会请求 ComfyUI
- 工作流和当前选择会保存到 `data/workflows.json`
- OpenAI-compatible 接口骨架：`POST /v1/chat/completions`

## 启动开发模式

```bash
npm install
npm run dev
```

## 只启动后端

```bash
npm run dev:server
```

后端默认地址：

```text
http://127.0.0.1:7861
```

健康检查：

```text
GET http://127.0.0.1:7861/api/health
```

## Tavo HTTP 生图接口

```text
POST https://your-domain.example/api/tavo/generate
```

本地调试时：

```text
POST http://127.0.0.1:7861/api/tavo/generate
```

请求示例：

```json
{
  "prompt": "一个雨夜霓虹街头的电影感头像",
  "negativePrompt": "低质量，模糊，畸形",
  "width": 1024,
  "height": 1024
}
```

## 测试

```bash
npm test
```

当前测试覆盖：

- 工作流导入和一键切换
- 已提交任务使用工作流快照
- 工作流重启后持久化恢复
- Tavo 请求参数写入 ComfyUI workflow 节点
- 未提供参数时保留 workflow 默认值
- 默认安全模式不触发 ComfyUI
- OpenAI-compatible 消息解析和响应包装

## 构建

```bash
npm run build
```

## 打包 exe

```bash
npm run package
```

打包产物会生成在 `release` 目录。

## 配置说明

首次运行后，请在软件设置中填写自己的公网地址（如果使用内网穿透）或保留本机地址。

- `publicDomain`：填写使用者自己的域名；局域网使用时可以留空
- `publicBaseUrl`：填写使用者自己的完整地址；局域网使用时可以留空
- `comfyUrl`：填写本机 ComfyUI 地址，默认是 `http://127.0.0.1:8188/`
- `tavoApiKey`：按使用者自己的接口需求填写，留空表示不校验
- `enableComfyCalls`：确认工作流和模型后，再开启真实生图

软件运行数据保存在本地 `data/`，不会自动上传到任何 GitHub 仓库。

## 开源上传

不要上传 `data/`、`release-v5/`、`dist/`、`dist-electron/`、`node_modules/`、图片、日志或包含个人域名的配置文件。

```powershell
git init
git add .
git status
git commit -m "Initial open source release"
git branch -M main
git remote add origin https://github.com/你的用户名/tavo-comfyui-bridge.git
git push -u origin main
```

## 下一步需要配置

1. 把 `Tavo API Key` 改成正式密钥。
2. 导入真实的 ComfyUI workflow JSON。
3. 根据真实 workflow 节点，调整 prompt、negative prompt、宽度、高度等参数映射。
4. 确认 Tavo 接收图片的格式：Markdown 图片、URL 数组或纯文本链接。

## 重要说明

软件默认关闭真实 ComfyUI 调用。
只有在界面里打开“真实调用 ComfyUI”并保存配置后，`/api/tavo/generate` 和 `/v1/chat/completions` 才会请求 ComfyUI。
