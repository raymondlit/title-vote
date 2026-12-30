# 本地化部署完整说明

把系统装在会场的一台电脑上，评委设备和大屏通过局域网访问，不依赖外网。
按顺序做完「准备」和第一至四步即可使用；之后的章节是可选项和说明。

## 准备：安装软件并启动本地后端

| 项目 | 要求 |
| --- | --- |
| 电脑 | Windows 10/11、macOS 或 Linux，建议内存 8GB 以上 |
| Docker | Docker Desktop（Windows / Mac）或 Docker Engine（Linux） |
| Node.js | 20.19 或 22.12 以上版本 |
| Git | 用于下载源码 |

下载源码并进入源码根目录（以下命令如无说明都在这里执行）：

```sh
git clone <本仓库地址>
cd <仓库文件夹>
```

> **Windows 用户请先看**：以下所有命令都在 **PowerShell** 里执行（开始菜单搜索「PowerShell」），不要用「命令提示符」。
> 执行前先启动 Docker Desktop，等左下角显示运行中。Windows 上需要留意的地方汇总在文末「Windows 注意事项」。

本地后端（数据库、登录服务与网关）使用开源的自建后端，通过 Docker 运行。先下载并准备它的配置文件：

```sh
git clone --depth 1 --config core.autocrlf=false https://github.com/supabase/supabase supabase-local
cd supabase-local/docker
cp .env.example .env
cd ../..
```

`--config core.autocrlf=false` 不能省略：Windows 上的 Git 默认会改写文件的换行符，后端的启动脚本被改写后无法运行，
网关等容器会启动失败。

然后生成后端的全部密钥（数据库密码、`JWT_SECRET`、`ANON_KEY`、`SERVICE_ROLE_KEY` 等），不需要手工填写：

```sh
node deploy/local/gen-keys.mjs supabase-local/docker/.env
```

它会把密钥写入后端的 `.env`（原文件另存为 `.env.old`），并自动新建 `deploy/local/config.local`、
填好其中的 `ANON_KEY` 和 `SERVICE_ROLE_KEY`，第三步不用再抄写这两串很长的密钥。
后端已经启动并有数据后请勿再次执行（工具会拒绝），否则后端将连不上自己的数据库。

启动后端：

```sh
cd supabase-local/docker
docker compose up -d
cd ../..
```

首次启动要下载数 GB 的镜像，需要能访问镜像仓库的网络，耗时取决于网速；之后启动不再需要外网。
执行 `docker ps`，各容器显示 healthy 后，后端即在本机 8000 端口提供服务，数据库容器名为 `supabase-db`。

全新的本地数据库里没有任何账号。完成第一、二步后，就能用自己设定的超级管理员账号登录，
再在系统里新建高校、生成各校管理员和评委。

## 第一步：建立数据库结构

必须先执行 `supabase/migrations/`，再执行 `drizzle/migrations/`，两个目录内都按文件名顺序执行。

```sh
docker cp supabase/migrations supabase-db:/tmp/m1
docker cp drizzle/migrations supabase-db:/tmp/m2
docker exec supabase-db bash -c 'for f in /tmp/m1/*.sql /tmp/m2/*.sql; do echo $f; psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -1 -f $f || exit 1; done'
```

Windows（PowerShell）使用完全相同的三条命令，路径里的 `/` 保持不变，第三条请整行复制。

任何一个文件报错都会立即停下并显示文件名；全部通过后才进行第二步。
这一步只在全新的数据库上做一次；中途失败时，修正后从报错的那个文件起逐个执行，不要整体重跑。

## 第二步：创建初始超级管理员

```sh
docker cp deploy/local/seed-admin.sql supabase-db:/tmp/seed-admin.sql
docker exec supabase-db psql -U postgres -d postgres -v account=admin -v password='请换成您的密码' -f /tmp/seed-admin.sql
```

密码两边请用**单引号**。用双引号时，PowerShell 和终端会把密码里的 `$` 等符号悄悄改掉，
实际保存的密码就与您输入的不一样；密码本身也不要包含单引号或双引号。

| 参数 | 说明 |
| --- | --- |
| `account` | 登录账号，3-32 位小写字母、数字或下划线，默认 `admin`；也可以填邮箱 |
| `password` | 登录密码，必填，8-72 位半角字母、数字或符号，不含空格 |
| `full_name` | 显示姓名，默认「超级管理员」 |

看到「已创建超级管理员，登录账号：admin」即成功。系统启动后（第四步），在登录页用该账号和密码登录。
请务必先完成这一步再启动系统。

- 密码只以加密形式保存在数据库里，脚本和源码中都不留密码。
- 忘记密码时，用同一个 `account` 和新的 `password` 再执行一次第二步，密码即改为新值。
- 需要多位超级管理员时，换一个 `account` 再执行一次。
- 已是某高校管理员或评委的账号不能改为超级管理员，脚本会拒绝并提示换名。

## 常见提示

| 提示 | 处理 |
| --- | --- |
| 数据库结构尚未建立 | 先完成第一步 |
| 未填写密码 / 密码须为 8-72 位… | 按上表要求重新填写 `password` |
| permission denied for table users | 把两条命令中的 `-U postgres` 换成 `-U supabase_admin` |
| Windows 上中文提示显示为乱码 | 先执行 `chcp 65001` 再重新执行该命令；乱码只影响显示，不影响执行结果 |
| No such container: supabase-db | 后端没有启动，回到「准备」执行 `docker compose up -d`，并确认 Docker Desktop 正在运行 |

## 第三步：打包成独立服务

需要 Node.js 20.19 或 22.12 以上版本。在源码根目录执行：

```sh
npm install
```

打开「准备」阶段自动生成的 `deploy/local/config.local`（Windows：`notepad deploy\local\config.local`），
`ANON_KEY`、`SERVICE_ROLE_KEY` 和 `BACKEND_INTERNAL_URL` 已经填好，只需把 `BACKEND_URL` 改成本机的局域网地址，
如 `http://192.168.1.100:8000`（Windows 用 `ipconfig` 查看「IPv4 地址」，Mac / Linux 用 `ifconfig` 或 `ip addr`）。
没有用密钥工具时，把 `config.example` 复制为 `config.local` 并按文件内说明填写。保存后执行：

```sh
npm run build:local
```

Windows 上如果提示「无法加载文件 …npm.ps1，因为在此系统上禁止运行脚本」，把命令里的 `npm` 换成 `npm.cmd`
（如 `npm.cmd install`、`npm.cmd run build:local`）即可。

完成后得到 `deploy/local/dist` 文件夹，里面是完整的独立服务：

| 内容 | 说明 |
| --- | --- |
| `app/` | 系统本身，已包含运行所需的全部文件，不需要再安装依赖 |
| `start.bat` / `start.sh` | 一键启动 |
| `config.local` | 本次打包使用的配置，含后端密钥，请勿外传 |
| `database/` | 第一、二步用到的数据库脚本副本 |

## 第四步：启动

把整个 `dist` 文件夹复制到要运行的电脑（只需装有 Node.js），Windows 双击 `start.bat`，
Mac / Linux 执行 `./start.sh`。在源码目录里也可以直接执行 `npm run start:local`。

窗口会显示本机地址和局域网地址，评委设备和大屏用局域网地址访问。关闭窗口即停止服务。

- 修改 `PORT`、`SERVICE_ROLE_KEY`、`BACKEND_INTERNAL_URL` 或各项 `HTTPS` 设置：改 `config.local` 后重新启动。
- 修改 `BACKEND_URL` 或 `ANON_KEY`：这两项已写进页面，需要重新执行 `npm run build:local`；
  启动时发现不一致会直接提示。
- 提示端口已被占用：系统可能已在运行，或换一个 `PORT`。
- Windows 双击后提示 `Node.js was not found`：这台电脑还没有安装 Node.js，安装后重新双击。
- 局域网内其他设备打不开：在本机防火墙放行该端口。Windows 首次启动时会弹出「Windows 安全中心」提示，
  请勾选「专用网络」并点「允许访问」；没有弹出或点错时，用「以管理员身份运行」的 PowerShell 执行：

  ```sh
  netsh advfirewall firewall add rule name="TitleVote" dir=in action=allow protocol=TCP localport=3000,3443
  ```

## 内网转发地址（BACKEND_INTERNAL_URL）

评委设备的登录、投票请求都先到本系统，再由本系统转发给后端。`config.local` 里有两个地址：

| 配置项 | 谁在用 | 建议填写 |
| --- | --- | --- |
| `BACKEND_URL` | 评委设备的浏览器（仅用于结果即时刷新） | 本机的局域网地址，如 `http://192.168.1.100:8000` |
| `BACKEND_INTERNAL_URL` | 本系统自身（转发、创建账号、重置密码、退回选票等） | 同一台电脑填 `http://127.0.0.1:8000`；留空则与 `BACKEND_URL` 相同 |

填写内网地址后，转发不再经过网卡和防火墙；即使现场更换网络导致局域网地址变化，登录和投票仍然可用
（此时只有即时刷新退回为定时刷新，重新打包后恢复）。

启动窗口会显示实际使用的「后端转发地址」。若显示「暂时连不上后端」，请确认本地后端已启动并核对该地址；
后端恢复后不需要重启本系统。

## 现场 HTTPS 与证书

在 `config.local` 中把 `HTTPS=off` 改为 `HTTPS=on` 后重新启动（不需要重新打包）。启动窗口会显示：

- `https://本机地址:3443`：评委设备和大屏使用的地址；
- `http://本机地址:3000/local-ca.crt`：本地根证书的下载地址；
- `http://本机地址:3000`：没有安装证书的设备仍可照常使用。

首次启动会在 `certs.local` 文件夹里自动生成一张「本地根证书」和一张本机用的服务器证书。
**每台设备只需安装一次本地根证书**，之后访问 `https://` 地址不再提示不安全。

### 各设备安装本地根证书

| 设备 | 步骤 |
| --- | --- |
| iPad / iPhone | 用 Safari 打开证书下载地址并允许下载 → 设置 → 通用 → VPN与设备管理 → 安装该描述文件 → 设置 → 通用 → 关于本机 → 证书信任设置 → 打开该证书的开关 |
| Windows | 下载后双击 `local-ca.crt` → 安装证书 → 本地计算机 → 将所有的证书都放入下列存储 → 受信任的根证书颁发机构 → 完成，然后重开浏览器 |
| Mac | 下载后双击加入「钥匙串访问」→ 双击该证书 → 信任 → 使用此证书时选「始终信任」 |
| 安卓 | 设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书，选择下载的文件 |

### 需要知道的事

- 本机的局域网地址变化、或服务器证书临近到期（有效期约 13 个月）时，启动时会自动换发，
  **已安装过根证书的设备不用做任何事**。根证书有效期 10 年。
- `certs.local` 里的 `ca.key` 是根证书的私钥，请勿外传；整个文件夹丢失后会重新生成，所有设备需重新安装。
  重新打包时会自动带上已有的 `certs.local`。
- 想用域名访问（如 `vote.lan`）时，把域名填进 `HTTPS_HOSTS` 后重新启动。
- 单位有自己签发的证书时，填写 `HTTPS_CERT_FILE` 和 `HTTPS_KEY_FILE`，系统不再生成现场证书。
- 用 `https://` 地址访问时，如果 `BACKEND_URL` 是 `http://` 地址，浏览器不允许页面直连后端，
  结果页和大屏会改为定时刷新（约几秒一次），登录、投票和计票不受影响。

## 备份与恢复

每场评审结束后导出一次数据库，并把文件拷到另一处保存（文件名里的日期请换成当天，只用英文和数字）：

```sh
docker exec supabase-db pg_dump -U postgres -d postgres -Fc -f /tmp/titlevote.dump
docker cp supabase-db:/tmp/titlevote.dump ./titlevote-20270101.dump
```

恢复到一台新电脑时，先完成「准备」，再执行：

```sh
docker cp ./titlevote-20270101.dump supabase-db:/tmp/titlevote.dump
docker exec supabase-db pg_restore -U postgres -d postgres --clean --if-exists /tmp/titlevote.dump
```

恢复会覆盖目标数据库的现有内容，请先在备用电脑上演练一次，确认能正常登录并看到历史结果后再用于正式环境。

## 日常启停

| 操作 | 方法 |
| --- | --- |
| 启动 | 先在 `supabase-local/docker` 执行 `docker compose up -d`，再启动本系统（第四步） |
| 停止 | 关闭本系统窗口；需要时在 `supabase-local/docker` 执行 `docker compose stop` |
| 升级 | 更新源码后，对新增的数据库脚本重做第一步中对应文件，再重新执行第三、四步 |

请勿执行 `docker compose down -v`，它会删除全部数据。

## Windows 注意事项

| 环节 | 要点 |
| --- | --- |
| 命令窗口 | 全程使用 PowerShell；「命令提示符」不认识文档里的单引号和 `cp` |
| Docker Desktop | 安装时按提示启用 WSL 2，每次开机后先启动它再操作后端 |
| 下载后端 | 必须带 `--config core.autocrlf=false`，否则网关容器起不来；已经下载错了就删掉 `supabase-local` 文件夹重新下载 |
| 密钥 | 用 `node deploy/local/gen-keys.mjs` 生成；后端自带的生成脚本在 PowerShell 里不能运行 |
| 密码 | 第二步的密码用单引号包住 |
| npm | 提示禁止运行脚本时改用 `npm.cmd` |
| 记事本 | 直接用 `notepad deploy\local\config.local` 打开并保存；不要「另存为」，否则会变成 `config.local.txt`，启动时会提示改名 |
| 防火墙 | 首次启动时允许「专用网络」访问；会场网络在 Windows 里要设为「专用」 |
| 休眠 | 评审期间在「电源和睡眠」里把睡眠设为「从不」，电脑睡眠后评委设备会全部断开 |

### 这套流程在 Windows 上验证到了哪一步

以下环节已用 Windows 版 Node.js 22.12 和 PowerShell 7 在模拟环境中实际运行通过：
密钥工具（含 Windows 换行的 `.env`）并经真实登录服务确认密钥有效；第一、二步的命令在 PowerShell 新旧两种参数传递方式下原样送达；
数据库脚本带 Windows 换行时全部可执行；`npm install` 与 `npm run build:local` 打包成功；在带中文和空格的文件夹里双击 `start.bat` 启动、局域网访问、登录请求转发、
记事本保存的配置（带 BOM）、端口占用提示、开启 HTTPS 后生成证书并受信任访问。

以下环节需要真实的 Windows 电脑，尚未验证，首次部署请留出排查时间：
Docker Desktop 安装与后端容器启动、Windows PowerShell 5.1 本身、防火墙弹窗与 `netsh` 规则、在 Windows 上安装本地根证书。
