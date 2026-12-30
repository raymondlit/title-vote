# TitleVote Pro 职称评审推荐投票平台

面向高校职称评审会的推荐投票系统：管理员配置学校、评委、参评人员与投票规则，评委在电脑或 iPad 上表决，
系统实时计票并生成带签名位置的确认单与归档材料。

- 在线版本：https://titlevote.com
- 本地化部署：见下方「本地化部署」，完整说明在 [`deploy/local/README.md`](deploy/local/README.md)

## 主要功能

| 角色 | 功能 |
| --- | --- |
| 超级管理员 | 新建高校，生成各校管理员账号并分配权限 |
| 高校管理员 | 学校名称与 Logo 个性化；导入评委与参评人员；设置评审类别、学科分组和投票规则；发起、暂停、归档投票场次；多轮投票；实时结果与图表；退回个别或批量选票重投；应急纸质选票；会场进度大屏；评委签到表下载与签名识别绑定；确认单与全套归档材料（PDF / Word） |
| 评委 | 账号或扫码登录；逐人选择推荐、不推荐、弃权；超出名额时拦截并提示；提交前二次确认；断网时保留选择并自动补交；个人表决确认单 |

## 本地化部署

适用于把系统装在会场的一台电脑上，评委设备通过局域网访问，不依赖外网。

### 需要准备

| 项目 | 要求 |
| --- | --- |
| 电脑 | Windows 10/11、macOS 或 Linux，建议内存 8GB 以上 |
| Docker | Docker Desktop（Windows / Mac）或 Docker Engine（Linux），用于运行本地后端 |
| Node.js | 20.19 或 22.12 以上版本 |
| Git | 用于下载源码 |

### 步骤概览

Windows 上请全程使用 PowerShell（不是「命令提示符」），并先启动 Docker Desktop；
其他注意事项见完整说明文末的「Windows 注意事项」。

1. **下载源码**

   ```sh
   git clone <本仓库地址>
   cd <仓库文件夹>
   ```

2. **启动本地后端**（数据库、登录服务与网关，默认端口 8000）

   ```sh
   git clone --depth 1 --config core.autocrlf=false https://github.com/supabase/supabase supabase-local
   cd supabase-local/docker
   cp .env.example .env
   cd ../..
   node deploy/local/gen-keys.mjs supabase-local/docker/.env
   cd supabase-local/docker
   docker compose up -d
   cd ../..
   ```

   `gen-keys.mjs` 自动生成后端的全部密钥，并新建填好密钥的 `deploy/local/config.local`。
   `--config core.autocrlf=false` 在 Windows 上不能省略，否则后端网关无法启动。

3. **建立数据库结构**（先 `supabase/migrations`，再 `drizzle/migrations`）

   ```sh
   docker cp supabase/migrations supabase-db:/tmp/m1
   docker cp drizzle/migrations supabase-db:/tmp/m2
   docker exec supabase-db bash -c 'for f in /tmp/m1/*.sql /tmp/m2/*.sql; do echo $f; psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -1 -f $f || exit 1; done'
   ```

4. **创建初始超级管理员**（密码自己设定，源码中不保存）

   ```sh
   docker cp deploy/local/seed-admin.sql supabase-db:/tmp/seed-admin.sql
   docker exec supabase-db psql -U postgres -d postgres -v account=admin -v password='请换成您的密码' -f /tmp/seed-admin.sql
   ```

   密码请用单引号包住，双引号会让密码里的 `$` 等符号被悄悄改掉。

5. **填写配置并打包**

   把第 2 步生成的 `deploy/local/config.local` 中的 `BACKEND_URL` 改成本机局域网地址
   （如 `http://192.168.1.100:8000`），其余各项已自动填好，然后：

   ```sh
   npm install
   npm run build:local
   ```

6. **启动**

   ```sh
   npm run start:local
   ```

   或把 `deploy/local/dist` 文件夹整体复制到运行电脑，Windows 双击 `start.bat`，Mac / Linux 执行 `./start.sh`。
   窗口会显示本机地址和局域网地址，用第 4 步的账号登录后即可新建高校、导入名单。

7. **（可选）开启现场 HTTPS**：把 `config.local` 中的 `HTTPS=off` 改为 `HTTPS=on` 后重新启动，
   每台评委设备安装一次本地根证书。

8. **备份**：每场评审结束后导出数据库。

   ```sh
   docker exec supabase-db pg_dump -U postgres -d postgres -Fc -f /tmp/titlevote.dump
   docker cp supabase-db:/tmp/titlevote.dump ./titlevote-20270101.dump
   ```

各步骤的参数说明、常见提示、内网转发地址、各类设备安装证书的方法，见
[`deploy/local/README.md`](deploy/local/README.md)。

### 安全提示

- `config.local`、`certs.local` 和后端的 `.env` 含有密钥，请勿上传到代码仓库或外传。
- 请务必先完成第 4 步再启动系统，并使用自己设定的强密码。
- 防火墙只需对会场局域网放行系统端口（默认 3000，开启 HTTPS 时另加 3443）。

## 开发

```sh
npm install
npm run dev
```

规则测试：`bunx vitest run --root . --dir src/lib`；本地证书与密钥工具测试：`node --test deploy/local/cert.test.mjs deploy/local/gen-keys.test.mjs`；
初始管理员脚本验证：`tests/e2e/seed_admin.sh`。

本项目使用 [Lovable](https://lovable.dev) 构建，在 Lovable 中的每次修改都会同步到本仓库。
