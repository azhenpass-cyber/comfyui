// Tavo ComfyUI Connector - entry.js
//
// 注意：Tavo 0.92.1 不执行插件 entry.js（只加载 htmlFragment），
// 自动生图 + 固化的完整逻辑都在 ui/panel.html 里（autoFreezeScanOnce）。
// 这里保持空实现，避免与 panel.html 双跑造成同一提示词重复请求。

// 如果将来宿主开始执行 entry.js，也不要在这里发生成请求——
// panel.html 已是唯一生成入口。
