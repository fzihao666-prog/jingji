# Ubuntu 24.04 首次生产部署手册

本手册采用固定的发布链路：**Mac（Colima）构建 `linux/amd64` 镜像 → 阿里云 ACR → Ubuntu ECS 拉取运行 → Nginx 提供 HTTPS**。服务器不克隆代码、不构建镜像，也不访问 Docker Hub；这样可避开国内 Docker Hub 网络不稳定，让常规更新通过镜像标签发布；涉及数据库兼容迁移时，回滚还需按第 6 节处理数据兼容与恢复。

> 域名：`jingjity.xin`；公网 IPv4：`182.92.6.195`。
>
> ACR 镜像：`crpi-0mzy172e4og0xh7s.cn-hangzhou.personal.cr.aliyuncs.com/docker_soren/jingji`。
>
> 命令块按身份标注。root 命令不加 `sudo`；日常容器操作使用 `deploy`。命令内以 `#` 开头的是注释。若 macOS zsh 粘贴注释报 `command not found: #`，先执行 `setopt interactivecomments`，或不要复制注释行。

## 0. 上线前检查

1. 在 DNS 服务商添加根域名 `@` 的 `A` 记录，值为 `182.92.6.195`。待解析生效后执行 `dig +short jingjity.xin`，结果应为该 IP。
2. 中国内地阿里云 ECS 对外提供网站前，完成域名实名认证、ICP备案；按当地要求完成公安联网备案。未备案时不要公开上线。
3. 在阿里云安全组中仅放行：TCP 80、443（公网）；TCP 22（仅办公出口 IP / 堡垒机）。**不要放行 8787**。
4. 本地先完成项目检查和提交。SQLite 数据库、上传文件、`.env` 都只保留在服务器，不得提交至 Git 或镜像。

## 1. root：首次初始化系统、账户、Docker 与 Nginx

保持当前 root SSH 会话不断开，执行：

```bash
# 安装安全更新与后续命令需要的基础软件。
apt update && apt upgrade -y
apt install -y ca-certificates curl gnupg ufw nginx snapd

# 创建日常发布账户。已存在时跳过；该账户不设置登录密码。
id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos '' deploy

# 创建应用与持久化数据目录。数据库和上传文件会放在 /srv/jingji/data。
install -d -o deploy -g deploy -m 0750 /srv/jingji
install -d -o deploy -g deploy -m 0700 /srv/jingji/data

# 先允许 SSH，再启用防火墙，避免远程会话被误断开。
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
ufw status verbose
```

### 1.1 root：为 deploy 配置 SSH 公钥

本机若还没有密钥，在 **Mac 本地终端** 创建一对密钥（私钥保留在本机，设置口令是推荐做法）：

```bash
ssh-keygen -t ed25519 -a 100 -C 'jingji-production-deploy' -f ~/.ssh/id_ed25519
# 查看并复制公钥的一整行；只复制 .pub，绝不复制 id_ed25519 私钥。
cat ~/.ssh/id_ed25519.pub
```

回到仍保持连接的 **服务器 root** 会话，粘贴该公钥的一整行：

```bash
# Ghostty 如无法运行 nano，先执行此命令，仅影响当前 SSH 会话。
export TERM=xterm-256color
install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
nano /home/deploy/.ssh/authorized_keys
# 保存后修正 SSH 要求的权限。
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys
```

不要关闭 root 会话；另开一个 **Mac 本地终端** 验证 deploy：

```bash
# -i 指向 Mac 上的私钥路径，不是服务器中的 /home/deploy/.ssh/ 路径。
ssh -i ~/.ssh/id_ed25519 -o PreferredAuthentications=publickey -o PasswordAuthentication=no deploy@182.92.6.195 'id && groups'
```

验证成功后，按组织堡垒机与账号规范处理 root SSH。至少禁止 root 的密码认证；配置前先保留一个已验证可用的 deploy 会话：

```bash
# 服务器 root：先检查配置语法，再重载 SSH，不要重启服务器。
cp -a /etc/ssh/sshd_config /etc/ssh/sshd_config.bak.$(date +%F)
printf '%s\n' 'PermitRootLogin prohibit-password' 'PasswordAuthentication no' > /etc/ssh/sshd_config.d/99-jingji-hardening.conf
sshd -t && systemctl reload ssh
```

### 1.2 root：安装 Docker Engine 与 Compose 插件

Ubuntu 仓库中的 Docker 版本可能较旧，使用 Docker 官方仓库安装 Engine 和 Compose 插件：

```bash
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" > /etc/apt/sources.list.d/docker.list
apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker --version
docker compose version

# 允许 deploy 管理 Docker；随后必须重新登录 deploy，组权限才会生效。
usermod -aG docker deploy
```

本手册的 ECS 只访问 ACR，**不要**在服务器配置 Docker Hub 镜像加速器，也不要让 `compose.yaml` 保留 `build:`。如果曾因旧流程写入了可疑的 `/etc/docker/daemon.json`，先由运维确认内容；不要盲目覆盖其他业务的 Docker 配置。

### 1.3 root：确认 Nginx

```bash
# 本文使用已购买并手动上传的阿里云证书，不安装或运行 Certbot。
nginx -v
```

## 2. deploy：首次在服务器准备运行配置

从 Mac 重新登录，使 Docker 组权限生效：

```bash
ssh -i ~/.ssh/id_ed25519 deploy@182.92.6.195
groups   # 输出中必须包含 docker
docker ps   # 不应出现 /var/run/docker.sock permission denied
```

若没有 `docker` 组，请退出后重新登录；不要执行 `chmod 666 /var/run/docker.sock`。

创建生产环境文件。`.env` 含密钥，权限必须为 600；请按项目的 `.env.example` 填写所有必填项，尤其是生产 JWT 密钥、AI 密钥和数据库路径：

```bash
cd /srv/jingji
nano .env
chmod 600 .env
```

`.env` 至少应包含（其余业务配置按 `.env.example` 补齐）：

```dotenv
NODE_ENV=production
HOST=0.0.0.0
PORT=8787
DATABASE_PATH=/app/data/training-monitor.db
ATHLETE_PHOTO_ROOT=/app/data/uploads/athlete-photos
JWT_SECRET=替换为足够长的随机密钥
```

默认照片目录通过 `./data:/app/data` 保存在服务器宿主机。已有自定义照片目录的环境继续使用原路径和持久化挂载。备份与服务器迁移时同时保留数据库和照片目录。

生成随机密钥的示例（将输出复制到 `.env`，不要把输出发送到聊天或提交 Git）：

```bash
openssl rand -base64 48
```

在同一目录创建镜像标签文件。标签必须是已推送到 ACR 的 Git 提交短 SHA，例如 `0c7bd45`：

```bash
printf 'IMAGE_TAG=%s\n' 'replace-with-pushed-git-sha' > .env.compose
chmod 600 .env.compose
```

将仓库中的 `compose.yaml` 上传或复制到 `/srv/jingji/compose.yaml`。它必须只使用 ACR 镜像，关键内容如下；不要添加 `build:`：

```yaml
services:
  app:
    image: crpi-0mzy172e4og0xh7s.cn-hangzhou.personal.cr.aliyuncs.com/docker_soren/jingji:$IMAGE_TAG
    env_file:
      - ./.env
    environment:
      HOST: 0.0.0.0
      PORT: '8787'
    ports:
      - '127.0.0.1:8787:8787'
    volumes:
      - ./data:/app/data
    restart: unless-stopped
```

`environment` 固定容器内监听 `0.0.0.0:8787`，覆盖 `.env` 中的同名配置；宿主机仍只绑定 `127.0.0.1:8787`。若容器健康而宿主机 curl 报连接重置，先检查这两层监听地址。更新仓库的 `compose.yaml` 后须同步到服务器；发布脚本只切换镜像标签，不上传 Compose 配置。

## 3. Mac：安装 Colima，构建并推送到 ACR

在 **Mac 本地终端**，进入项目目录。以下步骤只需首次执行一次：

```bash
setopt interactivecomments
brew install docker docker-buildx colima
mkdir -p ~/.docker/cli-plugins
ln -sf "$(brew --prefix docker-buildx)/bin/docker-buildx" ~/.docker/cli-plugins/docker-buildx
chmod +x ~/.docker/cli-plugins/docker-buildx
# --vz-rosetta 让 linux/amd64 构建步骤走 Rosetta 2（比 qemu 模拟快 5~10 倍）；CPU/内存按 Mac 配置调整。
colima start --cpu 8 --memory 10 --disk 60 --vz-rosetta
docker context use colima
docker version
docker buildx version
```

若 `docker buildx version` 仍显示 unknown command，关闭并重新打开终端后重试上述软链接命令。不要使用服务器上的 Docker 来构建。

登录 ACR 并构建推送。密码应使用 ACR 控制台“访问凭证”页面生成/重置的**固定密码或临时密码**，不是阿里云网页登录密码。`Login Succeeded` 后出现本地凭据未加密警告不影响推送：

```bash
cd /Users/firstmac/code/jingji/jingji
docker login --username=soren_1 crpi-0mzy172e4og0xh7s.cn-hangzhou.personal.cr.aliyuncs.com

# 以当前 Git 提交作为不可变镜像标签；未提交代码先提交，确保版本可追踪。
TAG=$(git rev-parse --short HEAD)
IMAGE=crpi-0mzy172e4og0xh7s.cn-hangzhou.personal.cr.aliyuncs.com/docker_soren/jingji

# 强制产出 ECS 所需的 linux/amd64 镜像，并直接推送 ACR。
docker buildx build --platform linux/amd64 --tag "$IMAGE:$TAG" --push .
printf '已推送镜像：%s:%s\n' "$IMAGE" "$TAG"
```

如果 ACR 登录返回 `unauthorized: authentication required`，在 ACR 控制台重新生成访问凭证，确认用户名是 `soren_1`，并确认命名空间 `docker_soren` 中已创建仓库 `jingji`。不要尝试用阿里云账号网页登录密码。

Dockerfile 采用多阶段构建：构建阶段（`tsc -b && vite build`）跑在 Mac 原生 arm64 上（快），运行阶段才产出 linux/amd64 镜像（dist 产物与架构无关，amd64 的 `node_modules` 照常安装）。注意：**不要在 Apple Silicon 本机运行 linux/amd64 镜像做启动冒烟**——Rosetta 与 qemu 模拟执行 tsx/esbuild（Go 二进制）并发负载都会随机崩溃，这是模拟器限制而非镜像问题；启动验证以部署后 ECS 的 `curl --fail http://127.0.0.1:8787/` 为准，或临时构建原生架构镜像（去掉 `--platform`）验证应用行为。

## 4. deploy：从 ACR 拉取并启动

在服务器的 deploy 会话执行。首次需要登录 ACR；后续凭据仍有效时无需重复登录：

```bash
cd /srv/jingji
docker login --username=soren_1 crpi-0mzy172e4og0xh7s.cn-hangzhou.personal.cr.aliyuncs.com

# 填入第 3 节刚刚推送的 TAG；每次发布都要更新这里。
printf 'IMAGE_TAG=%s\n' 'replace-with-pushed-git-sha' > .env.compose
chmod 600 .env.compose

# 显式加载标签文件。不要使用裸 docker compose up -d，避免没有标签或误触发构建。
docker compose --env-file .env.compose pull
docker compose --env-file .env.compose up -d --remove-orphans
docker compose --env-file .env.compose ps
docker compose --env-file .env.compose logs --tail=200 app

# 应用只应在本机回环地址可访问。
curl --fail http://127.0.0.1:8787/ >/dev/null && echo '应用已就绪'
ss -lntp | grep ':8787' || true
```

`ss` 的结果必须是 `127.0.0.1:8787`，不能是 `0.0.0.0:8787` 或 `[::]:8787`。若 `pull` 成功而 `up` 仍试图构建 Node 镜像，说明服务器 `compose.yaml` 仍含 `build:` 或 image 指向错误，先修正文件再重试。

## 5. root：配置 Nginx 与已上传的 HTTPS 证书

本项目使用阿里云个人测试证书，不运行 Certbot。以下配置假定证书已经以 root 权限保存在：`/etc/nginx/ssl/jingjity.xin/jingjity.xin.pem` 与 `/etc/nginx/ssl/jingjity.xin/jingjity.xin.key`。证书中的域名必须覆盖 `jingjity.xin`。

```bash
# HTTP 只负责跳转 HTTPS；不要把应用端口 8787 公开给互联网。
cat > /etc/nginx/sites-available/jingjity.xin <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name jingjity.xin www.jingjity.xin;

    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name jingjity.xin www.jingjity.xin;

    ssl_certificate /etc/nginx/ssl/jingjity.xin/jingjity.xin.pem;
    ssl_certificate_key /etc/nginx/ssl/jingjity.xin/jingjity.xin.key;
    ssl_protocols TLSv1.2 TLSv1.3;

    client_max_body_size 20m;

    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 6;
    gzip_min_length 1024;
    gzip_types text/plain text/css text/javascript application/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:8787;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}
EOF
ln -sfn /etc/nginx/sites-available/jingjity.xin /etc/nginx/sites-enabled/jingjity.xin
rm -f /etc/nginx/sites-enabled/gdb.jingjity.xin
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
```

gzip 配置必须覆盖 `text/javascript`/`application/javascript` 与 `text/css`：Nginx 默认只压缩 `text/html`，而 Express 不压缩响应，缺了它 `/assets/*.js`、`*.css` 会以明文传输，首屏体积放大约 3 倍。静态资源的 `Cache-Control` 由应用发出（带内容 hash 的 `/assets` 文件一年 `immutable`，HTML 与无 hash 文件 `no-cache`），Nginx 不要再叠加 `expires`/`add_header Cache-Control`，避免重复响应头。

验证公网 HTTPS：

```bash
curl -I https://jingjity.xin/
curl -I http://jingjity.xin/
```

验证压缩必须使用真实 GET 请求并携带 `Accept-Encoding: gzip`，不能只检查 HTML 或普通 `curl -I`。在本地仓库执行：

```bash
node scripts/check-static-delivery.mjs https://jingjity.xin/
```

脚本只读检查入口引用的 JS/CSS，输出各资源下载耗时，资源达到站点配置的 1024 字节阈值却未启用 gzip、压缩响应缺少 `Vary: Accept-Encoding` 或未启用不可变长缓存时返回非零退出码。它不登录、不读取业务数据，不代表业务接口或用户所在地网络的性能验收。

**更新应用镜像不会同步宿主机 Nginx 配置。** 如果脚本提示未压缩，先备份当前站点配置，执行 `sudo nginx -T` 确认实际处理该域名的 HTTPS `server`，将上面的 gzip 指令补入该配置（保留原证书、代理及安全头），再执行 `sudo nginx -t && sudo systemctl reload nginx` 并重新检查。配置检查失败时不要 reload；需要回滚时恢复备份并重新校验、reload。不要直接覆盖已有证书与站点配置。

阿里云个人测试证书无法自动续期；到期前在控制台重新申请、下载并替换 `.pem` 和 `.key`，再执行 `nginx -t && systemctl reload nginx`。同一域名由多台服务器提供服务时，必须在每台服务器上分别安装证书及私钥。

### 5.1 登录真实 IP 与 Docker 网关

应用通过 `server/core/trusted-proxy.ts` 仅信任回环来源及当前生产 Docker 网关 `172.18.0.1` 的直接一跳。保留 Nginx 的 `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`，不要改为信任所有转发来源或开放公网 8787。

该修复随应用镜像发布，无需修改 Compose 或 Nginx。发布后分别使用两个不同公网出口（例如 Wi-Fi 与手机流量）发起请求，核对应用请求日志中的 `ip` 已是对应客户端 IP，而非 Docker 网关。同一公网出口的用户仍共享 IP 限流。重建 Docker 网络时先核对实际网关；若改变，需同步精确受信任地址、重新测试和发布，不能扩大为整个私网。

## 6. 日常更新与回滚

每次更新都在 Mac 先构建推送，再在服务器切换标签；绝不在 ECS 使用 `docker compose build`。

### 多项目结构升级：先停写、备份，再启动

本次升级会新增发生时项目、活动、踏频和测试上下文，重建 `test_sessions` 旧唯一键，并给首次提交摘要增加版本字段。发布脚本的健康检查及换镜像不等于完成数据迁移验收；首次升级须安排维护窗口，在恢复对外访问前完成以下步骤：

1. 确认实际 `DATABASE_PATH`、宿主机挂载位置、当前健康镜像标签及网页/小程序配套版本。暂停自动发布并阻止客户端写入，执行 `docker compose --env-file .env.compose stop app`，确认所有访问该库的进程都已停止。
2. 用 SQLite `.backup` 为实际数据库生成独立的完整备份，保留权限为 0600，并同步到异机位置；验证备份可打开、`PRAGMA integrity_check` 为 ok、`PRAGMA foreign_key_check` 无异常，记录训练/测试、测量及 AI 建议子表行数和可恢复镜像。先在隔离副本运行新镜像，检查原 ID、子表、索引、自增序号及重复启动，不对正式库运行测试脚本。
3. 保持维护状态再启动新镜像。正式初始化在接受业务请求前执行幂等迁移；已有文件库另生成同目录 `backups/before-multi-sport-*.db`。无证据历史归属保持待核实，不从当前档案补成已确认；旧报告保留原快照。检查日志、外键、关键行数及受影响统计，确认同日多协议和试次可区分后才恢复写入。迁移失败不得通过删表、删记录或跳过校验继续启动。
4. 迁移中途失败时，迁移事务回滚且恢复外键设置；保留失败日志与备份，修复后先在副本重试。若需恢复备份，先再次停服务和所有写入，保全失败时整库及相关 WAL/SHM 文件，再按已演练流程恢复一致的完整数据库，防止旧 WAL 被套用到恢复后的库；核对外键、行数和关联后再启动兼容镜像。
5. 只有已验证能读写新结构的旧应用才可直接换回镜像。回退至不兼容旧应用时，必须先停写并保全升级后的完整库及新记录，再恢复与旧应用相配套的迁移前整库；逐笔对账并制定新增记录的重放或保留方案，核对后才能恢复写入。不得仅删除新字段、新表或新协议记录，也不得直接用旧备份覆盖升级后新增数据。上传文件仍须独立保全。

上述为发布与恢复要求，不代表已执行生产迁移、浏览器或真机验收。应用内迁移备份不能替代维护窗口前的整库备份和恢复演练。

### 6.1 一键脚本（推荐）

`scripts/release.sh` 封装了下面的手动命令，在 Mac 本地执行：

```bash
# 日常发布：构建推送当前 HEAD 短 SHA 并部署（工作区有未提交改动会被拦截）
bash scripts/release.sh

# 回滚 / 重新部署已推送的旧标签（跳过构建）
bash scripts/release.sh --tag 896c3e6

# 只构建推送镜像，不部署；或先预览将执行的命令
bash scripts/release.sh --build-only
bash scripts/release.sh --dry-run
```

脚本行为：校验标签必须是十六进制 Git 短 SHA，`docker buildx build --platform linux/amd64 --push` 从已提交的源码归档构建和推送。默认拦截有未提交改动的工作区，`--allow-dirty` 仅跳过此检查。推送后通过 SSH 在服务器使用临时配置拉取镜像并启动，最多等待 120 秒让容器健康检查通过，再检查 `http://127.0.0.1:8787/health`。HTTP 检查最多重试 5 次，包含连接重置错误；验收通过后才更新正式 `.env.compose` 和成功历史。失败时保留正式配置、镜像及成功历史，恢复旧分包指针。若已尝试替换容器，请检查当前运行状态，确认数据库兼容后按提示手动恢复上一成功镜像。需要支持 `up --wait --wait-timeout` 的 Docker Compose 插件及支持 `--retry-all-errors` 的 curl（7.71.0 及以上，Ubuntu 24.04 自带版本满足）。镜像地址、服务器与 SSH 私钥可通过环境变量 `IMAGE`、`DEPLOY_USER`、`DEPLOY_HOST`、`DEPLOY_SSH_KEY`、`REMOTE_DIR` 覆盖。

**成功发布后自动清理旧镜像，无需额外定时任务：**

- 替换容器前从上一成功镜像提取公开的哈希分包，存入现有持久化挂载的 `data/.release-assets/`。新镜像优先使用当前版资源，缺失时使用上一版同名分包。该目录由发布脚本管理，不需要更新 Compose 或 Nginx；直接手动切镜像会跳过提取。
- 容器健康后，通过 HTTP 核对首页及当前版 JS/CSS 分包的状态与 MIME 类型。支持旧分包回退的镜像同时验证上一版分包。检查失败时保留成功记录与旧镜像。发布成功后清理更早的分包快照。

- 保留当前版本和部署目录 `.release-successful-images` 中最近的其他成功版本。首次接入时，若健康容器与正式配置一致，就用它作为上一版。该文件仅记录通过检查的镜像引用，不包含密钥。
- 重复发布当前版仍保留上一成功版；回滚成功后同样保留最近通过完整验收的其他版本。首次接入且无法确认上一成功版时，记录本次成功版本并跳过清理，下次成功发布再清理。
- 只删除本仓库中其余十六进制 Git SHA 标签，不清理 ACR 中的镜像、其他仓库、命名标签、数据库、上传文件或备份。容器仍引用的镜像及与保留版本共用镜像 ID 的标签会跳过，因此特殊情况下可能超过两版。
- 清理失败只给提示，不影响已成功的部署；`--build-only`、`--dry-run` 不执行清理。手动部署不触发这一步。
- 同一部署目录用 `.release.lock` 与 Ubuntu 自带的 `flock` 串行执行脚本发布；手动运维也应避免同时修改容器和镜像。

### 6.2 手动命令

```bash
# Mac：提交代码、构建并推送。
cd /Users/firstmac/code/jingji/jingji
git status
TAG=$(git rev-parse --short HEAD)
IMAGE=crpi-0mzy172e4og0xh7s.cn-hangzhou.personal.cr.aliyuncs.com/docker_soren/jingji
docker buildx build --platform linux/amd64 --tag "$IMAGE:$TAG" --push .

# ECS deploy：拉取新版本并滚动替换容器。
cd /srv/jingji
printf 'IMAGE_TAG=%s\n' '896c3e6' > .env.compose
chmod 600 .env.compose
docker compose --env-file .env.compose pull
docker compose --env-file .env.compose up -d --remove-orphans
curl --fail http://127.0.0.1:8787/ >/dev/null && echo '更新成功'
```

若启动或健康检查失败，先按本节的结构兼容与数据恢复要求判断。以下仅适用于已确认兼容当前数据库的镜像回滚：

```bash
cd /srv/jingji
printf 'IMAGE_TAG=%s\n' 'previous-working-tag' > .env.compose
docker compose --env-file .env.compose pull
docker compose --env-file .env.compose up -d --remove-orphans
docker compose --env-file .env.compose logs --tail=200 app
```

### 6.3 deploy：停止、启动与重启服务

以下命令在 **ECS 服务器的 deploy 会话**中执行，先进入部署目录：

```bash
cd /srv/jingji

# 停止应用服务，保留容器、数据库和上传文件。
docker compose --env-file .env.compose stop app

# 启动之前停止的已有容器。
docker compose --env-file .env.compose start app

# 重启应用服务。
docker compose --env-file .env.compose restart app
```

按需选择其中一条操作命令，停止后网站暂时不可用。`start` 仅启动已有容器；首次启动、容器已被移除，或修改了镜像标签、环境变量、Compose 配置时，使用：

```bash
cd /srv/jingji
docker compose --env-file .env.compose up -d app
```

更新镜像版本前仍需按 6.2 节执行 `pull`；`restart` 不会应用新的环境变量或 Compose 配置。启动或重启后检查状态，待应用就绪后确认 HTTP 响应：

```bash
docker compose --env-file .env.compose ps -a
curl --fail http://127.0.0.1:8787/ >/dev/null && echo '服务正常'
```

### 6.4 GitHub Actions 自动发布

仓库内置两个工作流（`.github/workflows/`）。它们与本节手动链路共用同一个 `scripts/release.sh`，不新增第二套发布逻辑。

| 工作流 | 触发 | 作用 |
| --- | --- | --- |
| `ci.yml` | `main`/`dev` 的 push 与 PR、手动 | 静态检查（ESLint、小程序类型检查、字典同步校验）、Vitest、接口冒烟 `npm run api-check`、`npm run check` 与 `npm run build`；Prettier 与 Stylelint 暂为非阻断作业 |
| `deploy.yml` | `main` 分支 CI 通过后自动；也可手动 | 构建 `linux/amd64` 镜像推送 ACR，再 SSH 到 ECS 切换镜像标签、等待健康检查；支持 `--tag` 回滚、`--build-only`、`--dry-run` |

配置（Settings → Secrets and variables → Actions）：

- Secrets：`ACR_USERNAME`、`ACR_PASSWORD`（ACR 访问凭证，不是阿里云网页登录密码）、`DEPLOY_SSH_KEY`（`deploy` 账户 ed25519 私钥全文）。
- Variables（均可省略，使用工作流内默认值）：`ACR_IMAGE`、`DEPLOY_HOST`、`DEPLOY_USER`、`REMOTE_DIR`。

注意事项：

- GitHub Actions 的出口 IP 不固定，ECS 安全组需放行其 TCP 22。不放行时改用手动触发，或继续在 Mac 上执行 `scripts/release.sh`。
- 未配置上述密钥时 `deploy.yml` 只打印警告并跳过发布，不会让工作流失败，便于先合并再补凭据。
- 运行器是原生 `linux/amd64`，不需要 Rosetta/QEMU；请勿用 Apple Silicon 本机运行 amd64 镜像做启动冒烟（见第 3 节说明）。

### 6.5 AI 模型、Key 与推理强度

本地配置与生产配置分离，发布脚本不会上传 `.env`。首次使用 `AI_REASONING_EFFORT`，必须先发布包含该能力的代码；之后仅修改模型或 Key 等配置，不需要构建新镜像。

1. Mac 项目根目录用 `nano .env` 修改 `AI_BASE_URL`、`AI_MODEL`、`AI_API_KEY`、`AI_REASONING_EFFORT`；不修改其他变量，不提交实际 Key。停止旧开发服务后运行 `npm run dev`，手动检查实际 AI 结果和模型标识，不能把备用模型或规则建议当成主模型成功。
2. 服务器以有权管理配置的账户进入 `/srv/jingji`，执行下方备份并编辑 `.env`，修改相同四项。主模型使用 DeepSeek 官方接口时，地址为 `https://api.deepseek.com`，推理强度可填 `none`、`low`、`high`、`max`，留空保持默认。备份包含凭据，权限同样必须为 0600。

```bash
cd /srv/jingji
umask 077
AI_CONFIG_BACKUP="/srv/jingji/.env.before-ai-$(date +%Y%m%d-%H%M%S)"
cp -p .env "$AI_CONFIG_BACKUP"
chmod 600 "$AI_CONFIG_BACKUP"
nano .env
chmod 600 .env
```

3. 首次发布该能力：完成本地测试、提交后，在 Mac 按 6.1 节执行 `bash scripts/release.sh`，新容器会读取服务器刚设置的配置。选择低峰，避免中断正在执行的录入、上传和 AI 请求。以后只改生产配置时，在服务器执行以下命令重新注入变量；`docker compose restart` 仍沿用旧容器环境，不能代替重建。

```bash
docker compose --env-file .env.compose up -d --force-recreate --no-deps --wait --wait-timeout 120 app
curl --fail http://127.0.0.1:8787/health
```

4. 可用以下只读命令确认容器收到配置，不输出 Key。输出只证明变量存在，仍需在系统中手动触发 AI、核对实际模型及是否兜底，成功后再停用旧 Key。

```bash
docker compose --env-file .env.compose exec -T app node -e 'console.log({baseUrl:process.env.AI_BASE_URL,model:process.env.AI_MODEL,reasoningEffort:process.env.AI_REASONING_EFFORT || "供应商默认",keyConfigured:Boolean(process.env.AI_API_KEY)})'
```

5. 配置有误时，在同一服务器会话执行 `cp -p "$AI_CONFIG_BACKUP" .env`、`chmod 600 .env`，再执行上面的容器重建与健康检查。重新登录需先恢复实际备份路径；旧 Key 若已撤销，不能靠恢复配置重新启用。镜像代码回退仍遵循本节既有数据库兼容规则。

## 7. 备份、排障与维护

容器更新不会删除 `./data`，但数据仍需异机备份。以下由 root 设置每日 SQLite 一致性备份（先安装 sqlite3）：

```bash
apt install -y sqlite3
install -d -o deploy -g deploy -m 0700 /srv/jingji/backups
crontab -e
# 加入下面一行：每天 03:15 生成备份；备份目录应再同步到 OSS 或其他异机位置。
15 3 * * * sqlite3 /srv/jingji/data/training-monitor.db ".backup '/srv/jingji/backups/training-monitor-$(date +\%F).db'"
```

备份保留底线：至少保留最近 7 天的每日成功备份，不采用“只留最近 2 份”。应用内备份默认保留滚动 7 天，且仅在新备份成功后清理；上述宿主机 cron 使用独立目录，本例未配置自动清理。异机同步及 OSS 生命周期策略也应至少覆盖 7 天，不能将应用目录的清理视为异机备份的保留策略。定期确认每日备份实际生成并验证恢复；服务停机或备份失败时，不能仅凭调度配置认定当天已有备份。

常用只读检查（deploy）：

```bash
cd /srv/jingji
docker compose --env-file .env.compose ps
docker compose --env-file .env.compose logs --tail=200 app
docker image ls 'crpi-0mzy172e4og0xh7s.cn-hangzhou.personal.cr.aliyuncs.com/docker_soren/jingji'
curl --fail http://127.0.0.1:8787/ >/dev/null && echo ok
```

常用系统与证书检查（root）：

```bash
nginx -t
systemctl status nginx --no-pager
journalctl -u docker -n 100 --no-pager
openssl x509 -in /etc/nginx/ssl/jingjity.xin/jingjity.xin.pem -noout -subject -dates
ss -lntp | grep -E ':(80|443|8787)\b' || true
```

不要执行 `docker compose down -v`，它可能删除命名卷；本项目的数据虽然使用宿主机挂载，仍应避免无必要的破坏性命令。不要把 `.env`、`.env.compose`、数据库、备份或 ACR 密码提交到仓库。
