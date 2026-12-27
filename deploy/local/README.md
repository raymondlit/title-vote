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
