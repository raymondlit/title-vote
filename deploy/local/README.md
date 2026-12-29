# 本地化部署：数据库初始化与初始管理员

全新的本地数据库里没有任何账号。按下面两步做完，就能用自己设定的超级管理员账号登录，
再在系统里新建高校、生成各校管理员和评委。

以下命令都在源码根目录执行，假设本地后端的数据库容器名为 `supabase-db`。

## 第一步：建立数据库结构

必须先执行 `supabase/migrations/`，再执行 `drizzle/migrations/`，两个目录内都按文件名顺序执行。

Mac / Linux：

```sh
docker cp supabase/migrations supabase-db:/tmp/m1
docker cp drizzle/migrations supabase-db:/tmp/m2
docker exec supabase-db bash -c 'for f in /tmp/m1/*.sql /tmp/m2/*.sql; do echo "$f"; psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -1 -f "$f" || exit 1; done'
```

Windows（PowerShell）使用同样的三条命令，把路径里的 `/` 保持不变即可。

任何一个文件报错都会立即停下并显示文件名；全部通过后才进行第二步。

## 第二步：创建初始超级管理员

```sh
docker cp deploy/local/seed-admin.sql supabase-db:/tmp/seed-admin.sql
docker exec supabase-db psql -U postgres -d postgres -v account=admin -v password="请换成您的密码" -f /tmp/seed-admin.sql
```

| 参数 | 说明 |
| --- | --- |
| `account` | 登录账号，3-32 位小写字母、数字或下划线，默认 `admin`；也可以填邮箱 |
| `password` | 登录密码，必填，8-72 位半角字母、数字或符号，不含空格 |
| `full_name` | 显示姓名，默认「超级管理员」 |

看到「已创建超级管理员，登录账号：admin」即成功。打开系统登录页，用该账号和密码登录。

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

## 第三步：打包成独立服务

需要 Node.js 20.19 或 22.12 以上版本。在源码根目录执行：

```sh
npm install
```

把 `deploy/local/config.example` 复制为 `deploy/local/config.local`，按文件内说明填写本地后端的地址、
`ANON_KEY`、`SERVICE_ROLE_KEY` 和端口，然后执行：

```sh
npm run build:local
```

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
- 局域网内其他设备打不开：在本机防火墙放行该端口。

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
