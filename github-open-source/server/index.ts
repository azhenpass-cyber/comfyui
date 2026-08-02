import { createBridgeApp } from './app';

const { app, configStore } = createBridgeApp();
const config = configStore.load();

app.listen(config.localApiPort, () => {
  console.log(`Tavo-ComfyUI 中转后端已启动：http://127.0.0.1:${config.localApiPort}`);
  console.log(`公网域名配置：${config.publicBaseUrl}`);
});
