# 乘风2027运气赛后端

## 项目简介
乘风2027运气赛管理系统后端API服务

## 技术栈
- Node.js + Express
- MongoDB + Mongoose
- JWT 认证

## 快速开始

### 1. 安装依赖
```bash
npm install
```

### 2. 配置环境变量
复制 `.env.example` 为 `.env`。开发环境连接独立的本地 MongoDB，设置独立随机的 `JWT_SECRET`，并在初始化空数据库时设置管理员登录码 `SF_ADMIN_LOGIN_CODE`。已有管理员的数据库继续使用当前账号配置。

### 3. 导入演示数据（可选）

以下命令在启动服务前运行，只在空的本地 `shengfeng2027_dev` 或 `shengfeng2027_test` 数据库中可用。

```bash
npm run seed
```

跳过导入时，服务首次启动会初始化管理员、赛季和曲库，选手可通过管理员端创建。设置 `SF_SEED_DEMO_PLAYERS=true` 可在非生产环境为尚无选手的数据库创建示例选手。

### 4. 启动服务
```bash
npm start
# 或开发模式
npm run dev
```

登录会话和账号变更由后端统一校验。部署引入会话记录的版本后，既有客户端需要重新登录一次。生产 MongoDB 使用副本集或分片集群时，赛季重开和完全重置会在数据库事务中提交。开发用单节点按顺序写入。

### 访问审计的访客 IP

「操作日志 → 访问与操作审计」记录发起访问的客户端 IP。生产后端监听 `127.0.0.1` 时，需由前置代理传递访客地址。若前置 Nginx 直接接收访客连接，在转发 `/api/` 和 `/socket.io/` 的配置块中设置：

```nginx
proxy_set_header X-Real-IP $remote_addr;
```

在后端 `.env` 设置 `SF_AUDIT_PROXY_IP_HEADER=x-real-ip`，重新加载代理并重启后端。若 Nginx 前还有 Cloudflare 等 CDN，先在代理层从可信入口还原访客地址，再将还原后的 `$remote_addr` 转发给后端。使用 `x-forwarded-for` 时，最后一项必须由本机代理追加为实际访客 IP。后端收到本机连接但没有有效访客地址时显示「未获取」。既有记录中的回环地址也显示为「未获取」。

`npm test` 默认使用进程内测试数据验证 HTTP 权限、赛季生命周期、组队和训练。设置 `SF_TEST_MONGOD_BINARY` 指向本机的 `mongod` 可一并运行完整赛事回归。该用例自行创建临时数据库和随机账号。

## API 接口

### 认证模块 `/api/auth`
- POST `/login` - 登录
- GET `/me` - 获取当前用户
- POST `/logout` - 登出

### 赛季模块 `/api/season`
- GET `/` - 获取当前赛季
- PUT `/stage` - 切换阶段

### 用户模块 `/api/users`
- GET `/` - 获取用户列表
- GET `/:id` - 获取指定用户
- PUT `/:id` - 更新用户信息

### 队伍模块 `/api/teams`
- GET `/` - 获取队伍列表
- GET `/:id` - 获取指定队伍
- POST `/` - 创建队伍
- POST `/:teamId/apply` - 申请入队
- POST `/:teamId/invite` - 邀请入队
- POST `/:teamId/invite/:userId/accept` - 接受邀请
- POST `/:teamId/invite/:userId/reject` - 拒绝邀请
- POST `/:teamId/lock` - 锁定队伍
- DELETE `/:teamId/members/:userId` - 移出队员
- POST `/:teamId/song` - 选择歌曲

### 歌曲模块 `/api/songs`
- GET `/` - 获取歌曲列表
- POST `/` - 添加歌曲
- PUT `/:id` - 更新歌曲

### 训练模块 `/api/training`
- GET `/cards` - 获取训练卡列表
- POST `/cards` - 添加训练卡
- PUT `/cards/:id` - 更新训练卡
- DELETE `/cards/:id` - 删除训练卡
- POST `/draw/:userId` - 抽卡
- GET `/records` - 获取训练记录

### 彩排模块 `/api/rehearsal`
- GET `/` - 获取彩排结果
- POST `/:teamId` - 开始彩排

### 公演模块 `/api/performance`
- GET `/` - 获取队伍公演结果
- GET `/players` - 获取选手得分
- POST `/calculate` - 执行公演结算

### 淘汰模块 `/api/elimination`
- GET `/` - 获取淘汰结果
- POST `/` - 生成淘汰

### 日志模块 `/api/logs`
- GET `/` - 获取操作日志
- POST `/` - 添加日志

## 默认登录码
- 管理员: `ADMIN2027`
- 选手: `CF2027-A001` ~ `CF2027-A016`
