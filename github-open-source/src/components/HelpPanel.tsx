import { useState } from 'react';

type Section = 'usage' | 'tunnel' | 'lan';

export function HelpPanel() {
  const [section, setSection] = useState<Section>('usage');

  return (
    <div className="grid">
      <article className="panel wide">
        <div className="panelHeader">
          <span className="title"><span className="icon">?</span>使用教程与故障排查</span>
          <div className="btnRow">
            <button className={section === 'usage' ? 'btnSmall' : 'ghost'} style={section === 'usage' ? { borderColor: 'var(--neon-cyan)', color: 'var(--neon-cyan)' } : {}} onClick={() => setSection('usage')}>软件使用</button>
            <button className={section === 'tunnel' ? 'btnSmall' : 'ghost'} style={section === 'tunnel' ? { borderColor: 'var(--neon-cyan)', color: 'var(--neon-cyan)' } : {}} onClick={() => setSection('tunnel')}>内网穿透</button>
            <button className={section === 'lan' ? 'btnSmall' : 'ghost'} style={section === 'lan' ? { borderColor: 'var(--neon-cyan)', color: 'var(--neon-cyan)' } : {}} onClick={() => setSection('lan')}>局域网连不上</button>
          </div>
        </div>

        {section === 'usage' && <UsageGuide />}
        {section === 'tunnel' && <TunnelGuide />}
        {section === 'lan' && <LanTrouble />}
      </article>
    </div>
  );
}

function H({ children }: { children: React.ReactNode }) {
  return <h3 style={{ margin: '20px 0 10px', fontSize: 15, color: 'var(--text-bright)', letterSpacing: '0.04em', borderBottom: '1px solid var(--border)', paddingBottom: 8 }}>{children}</h3>;
}
function P({ children }: { children: React.ReactNode }) {
  return <p style={{ margin: '8px 0', lineHeight: 1.8, color: 'var(--text-primary)', fontSize: 14 }}>{children}</p>;
}
function Code({ children }: { children: React.ReactNode }) {
  return <code style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 4, background: 'var(--bg-elevated)', color: 'var(--neon-cyan)', fontFamily: "Consolas, monospace", fontSize: 13, margin: '0 2px' }}>{children}</code>;
}
function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 12, margin: '10px 0', alignItems: 'flex-start' }}>
      <span style={{ flex: '0 0 auto', width: 24, height: 24, borderRadius: '50%', background: 'linear-gradient(135deg, var(--neon-cyan), var(--neon-blue))', color: '#04111f', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: 12, }}>{n}</span>
      <div style={{ flex: 1, lineHeight: 1.8, color: 'var(--text-primary)', fontSize: 14 }}>{children}</div>
    </div>
  );
}
function Note({ type, children }: { type: 'info' | 'warn'; children: React.ReactNode }) {
  const color = type === 'warn' ? 'var(--neon-yellow)' : 'var(--neon-purple)';
  const bg = type === 'warn' ? 'rgba(251,191,36,0.08)' : 'rgba(167,139,250,0.08)';
  return (
    <div style={{ margin: '12px 0', padding: '12px 16px', borderRadius: 8, background: bg, border: `1px solid ${color}55`, fontSize: 13, lineHeight: 1.7, color: 'var(--text-primary)' }}>
      <strong style={{ color }}>{type === 'warn' ? '⚠ 注意' : 'ℹ 提示'}</strong> {children}
    </div>
  );
}

function UsageGuide() {
  return (
    <div>
      <P>本软件是 <strong>Tavo 与 ComfyUI 之间的中转桥</strong>。Tavo 正则匹配后请求你的公网地址，软件调用本机 ComfyUI 生图并返回图片。下面按使用顺序说明。</P>

      <H>一、首次启动</H>
      <Step n={1}>双击 <Code>Tavo ComfyUI Bridge.exe</Code> 启动软件，会自动在本机 <Code>127.0.0.1:7861</Code> 启动中转服务。</Step>
      <Step n={2}>顶部状态栏确认：<span className="pill" style={{ padding: '3px 10px' }}><span className="dot green" />服务在线</span> 表示后端正常。</Step>
      <Step n={3}>若 <span className="pill" style={{ padding: '3px 10px' }}><span className="dot red" />ComfyUI 未连接</span>，需先在本机跑起 ComfyUI（默认 <Code>http://127.0.0.1:8188</Code>）。</Step>

      <H>二、导入工作流（「工作流」标签页）</H>
      <Step n={1}>在 ComfyUI 里画好工作流，点「保存（导出 API 格式不行，要导出 workflow JSON）」，得到 <Code>.json</Code> 文件。</Step>
      <Step n={2}>回到本软件「工作流」标签页，把 <Code>.json</Code> 拖进拖拽区，或点击选择文件。软件会<strong>自动检测</strong>提示词、尺寸、种子等节点路径。</Step>
      <Step n={3}>填写工作流名称，点「导入工作流」。导入后会自动设为当前使用。</Step>
      <Step n={4}>若自动检测不准，点「编辑」手动修改各节点路径（格式 <Code>节点ID.widgets_values.位置</Code>，如 <Code>12.widgets_values.0</Code>）。</Step>

      <H>三、调节参数（「工作流」标签页下方）</H>
      <Step n={1}>「参数调节」区列出当前工作流所有可调节点（大模型、采样器、LoRA 等）。</Step>
      <Step n={2}>直接改滑块/输入框/下拉，改完点「保存参数并生效」即写入工作流，无需重新导入。</Step>

      <H>四、测试生图（「生图」标签页）</H>
      <Step n={1}>顶部会显示当前工作流的关键参数（尺寸、steps、cfg、sampler、seed 等）。</Step>
      <Step n={2}>在输入框写正面提示词，可选填负面提示词，点「生成测试图」。</Step>
      <Step n={3}>生成完成后下方显示预览图，可复制 URL 或新窗口打开。</Step>
      <Note type="warn">「真实调用 ComfyUI」开关关闭时是<strong>安全模式</strong>，不会真的生图。要生图必须在「设置」标签页打开此开关。</Note>

      <H>五、对接 Tavo（「设置」标签页）</H>
      <Step n={1}>「公网域名」填你的域名（如 <Code>bot77.zxy2.dev</Code>），「公网基础地址」填完整前缀（如 <Code>https://bot77.zxy2.dev</Code>）。</Step>
      <Step n={2}>「Tavo API Key」填与 Tavo 约定的密钥（留空则不校验）。</Step>
      <Step n={3}>「返回格式」选 Tavo 期望的格式（Markdown 图片 / URL 数组 / 纯文本链接）。</Step>
      <Step n={4}>点「保存配置」。之后 Tavo 请求 <Code>https://你的域名/api/tavo/generate-image</Code> 即可触发生图。</Step>

      <H>六、ComfyUI 引擎控制（「设置」标签页）</H>
      <Step n={1}>「ComfyUI 安装路径」点「浏览」选 ComfyUI 根目录（含 <Code>main.py</Code> 的文件夹）。</Step>
      <Step n={2}>点「启动 ComfyUI」可从这里拉起引擎；运行中可点「停止」。</Step>
      <Note type="info">也可独立用命令行启动 ComfyUI，只要它在 <Code>127.0.0.1:8188</Code> 能连上即可，不必非用本软件启动。</Note>

      <H>七、图片缓存</H>
      <P>「设置」标签页可查看图片缓存数量与占用，并支持清空缓存。</P>
    </div>
  );
}

function TunnelGuide() {
  return (
    <div>
      <P>要让 Tavo（公网）能访问你本机的中转服务，必须把本机 <Code>7861</Code> 端口暴露到公网。下面给两种方案。</P>

      <H>方案 A：用 Cloudflare Tunnel（推荐，免费免备案）</H>
      <Step n={1}>注册 Cloudflare，把域名（如 <Code>bot77.zxy2.dev</Code>）托管到 Cloudflare 的 DNS。</Step>
      <Step n={2}>本机安装 cloudflared：<Code>winget install --id Cloudflare.cloudflared</Code></Step>
      <Step n={3}>登录授权：<Code>cloudflared tunnel login</Code>，浏览器选你的域名。</Step>
      <Step n={4}>创建隧道：<Code>cloudflared tunnel create tavo</Code></Step>
      <Step n={5}>配置 DNS：<Code>cloudflared tunnel route dns tavo bot77.zxy2.dev</Code></Step>
      <Step n={6}>写配置文件 <Code>~/.cloudflared/config.yml</Code>：
        <pre style={{ background: 'var(--bg-input)', padding: 12, borderRadius: 8, marginTop: 8, fontSize: 12, fontFamily: "Consolas, monospace", color: 'var(--neon-cyan)', overflowX: 'auto' }}>{`tunnel: tavo
credentials-file: C:\\Users\\你的用户名\\.cloudflared\\<隧道ID>.json

ingress:
  - hostname: bot77.zxy2.dev
    service: http://127.0.0.1:7861
  - service: http_status:404`}</pre>
      </Step>
      <Step n={7}>启动隧道：<Code>cloudflared tunnel run tavo</Code>。保持窗口开着，或装成服务 <Code>cloudflared service install</Code>。</Step>
      <Step n={8}>回到本软件「设置」，公网域名填 <Code>bot77.zxy2.dev</Code>，公网基础地址填 <Code>https://bot77.zxy2.dev</Code>，保存。</Step>
      <Note type="info">Cloudflare Tunnel 不需要公网 IP、不用开端口映射、自带 HTTPS，最适合家宽。</Note>

      <H>方案 B：用 frp（有公网服务器时）</H>
      <Step n={1}>公网服务器跑 frps，配置端口 <Code>7000</Code>，开放 <Code>7861</Code> 端口。</Step>
      <Step n={2}>本机跑 frpc，配置：
        <pre style={{ background: 'var(--bg-input)', padding: 12, borderRadius: 8, marginTop: 8, fontSize: 12, fontFamily: "Consolas, monospace", color: 'var(--neon-cyan)', overflowX: 'auto' }}>{`[common]
server_addr = 你的公网IP
server_port = 7000

[tavo]
type = tcp
local_ip = 127.0.0.1
local_port = 7861
remote_port = 7861`}</pre>
      </Step>
      <Step n={3}>公网服务器用 Nginx 反代 <Code>7861</Code> 到 443 并配 HTTPS 证书，域名指过来。</Step>
      <Step n={4}>本软件「设置」填公网域名与基础地址，保存。</Step>

      <H>反向代理要点（Nginx 示例）</H>
      <P>无论哪种方案，最终都要让 <Code>https://你的域名</Code> 反代到本机 <Code>127.0.0.1:7861</Code>。Nginx 关键配置：</P>
      <pre style={{ background: 'var(--bg-input)', padding: 12, borderRadius: 8, fontSize: 12, fontFamily: "Consolas, monospace", color: 'var(--neon-cyan)', overflowX: 'auto' }}>{`location / {
  proxy_pass http://127.0.0.1:7861;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 600s;   # 生图慢，超时要拉长
  proxy_buffering off;        # 流式返回不缓冲
}`}</pre>
      <Note type="warn">生图可能要几分钟，<strong>proxy_read_timeout 务必 ≥ 600s</strong>，否则会 504 超时断开。</Note>
    </div>
  );
}

function LanTrouble() {
  return (
    <div>
      <P>症状：手机或局域网内另一台电脑，用 <Code>http://电脑局域网IP:7861</Code> 打开软件页面能显示，但功能（生图、配置）报错、转圈、或页面空白。原因和解决办法如下。</P>

      <H>原因 1：CORS 拦截（最常见）</H>
      <P>后端只允许 <Code>localhost:5173</Code> 和你填的「公网域名」访问。用局域网 IP 访问时，浏览器 origin 是 <Code>http://192.168.x.x:7861</Code>，不在白名单，所有 API 请求被 CORS 拦截。</P>
      <P><strong>解决</strong>：在「设置」→「公网域名」里填你的局域网 IP（如 <Code>192.168.1.100</Code>），保存后重启软件。这样白名单会加入 <Code>http://192.168.1.100</Code>。</P>
      <Note type="warn">这会让该局域网 IP 被永久放行。仅在自己可信的家庭/办公网络用，别在公共 WiFi 这样配。</Note>

      <H>原因 2：Windows 防火墙挡了 7861 端口</H>
      <P>页面能打开说明端口通了一半，但 Express 的 API 请求可能被防火墙单独拦。开放端口：</P>
      <Step n={1}>以管理员开 PowerShell，执行：
        <pre style={{ background: 'var(--bg-input)', padding: 10, borderRadius: 8, marginTop: 6, fontSize: 12, fontFamily: "Consolas, monospace", color: 'var(--neon-cyan)', overflowX: 'auto' }}>{`New-NetFirewallRule -DisplayName "Tavo Bridge 7861" `
+ `-Direction Inbound -Protocol TCP -LocalPort 7861 -Action Allow`}</pre>
      </Step>
      <Step n={2}>同时确认 ComfyUI 的 <Code>8188</Code> 端口本机能访问即可（ComfyUI 一般只在本机用，不需对外开）。</Step>

      <H>原因 3：apiBase 判定导致请求发错地址</H>
      <P>前端逻辑：非 localhost 访问时，API 会请求 <Code>http://当前域名:7861</Code>。用局域网 IP 访问是对的，但若你用了反代或端口不是 7861，会请求到错的地方。</P>
      <P><strong>解决</strong>：确保用 <Code>http://局域网IP:7861</Code> 直接访问，端口别改；或在「设置」里把 localApiPort 改成你要的端口并同步防火墙。</P>

      <H>原因 4：绑定了 127.0.0.1 而非 0.0.0.0</H>
      <P>本软件 <Code>app.listen(7861)</Code> 不指定 host，默认绑 <Code>0.0.0.0</Code>，理论局域网可达。若你改过代码或用别的方式启动，可能只绑了 127.0.0.1。</P>
      <P><strong>解决</strong>：在本机 <Code>netstat -ano | findstr 7861</Code>，看是不是 <Code>0.0.0.0:7861</Code>。若是 <Code>127.0.0.1:7861</Code> 则只本机可达，需改成 <Code>0.0.0.0</Code>。</P>

      <H>原因 5：手机用 4G/5G 而非 WiFi</H>
      <P>局域网 IP 只在同一个 WiFi/路由器下可达。手机用移动数据访问 <Code>192.168.x.x</Code> 必然失败。</P>
      <P><strong>解决</strong>：手机和电脑连同一个 WiFi；要外网用就看上面「内网穿透」教程。</P>

      <H>快速自查清单</H>
      <P>① 电脑 <Code>ipconfig</Code> 看局域网 IP → ② 手机连同一 WiFi → ③ 浏览器 <Code>http://电脑IP:7861</Code> 能开页面 → ④ 「设置」公网域名填该 IP 重启 → ⑤ 防火墙放行 7861 → ⑥ 试着生图。</P>
      <Note type="info">如果只是想在外面（外网）用手机生图，<strong>不要</strong>折腾局域网，直接用「内网穿透」教程把 7861 映射到公网域名，一劳永逸。</Note>
    </div>
  );
}
