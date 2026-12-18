# UU优选 后端镜像（含运营后台 / 跑腿端静态页与 AI 店长功能）
# 构建：docker build -t uu-shop-api .
# 运行：docker run -d -p 8787:8080 -v uu-data:/app/server/data --env-file server/.env uu-shop-api
FROM node:22-alpine

WORKDIR /app

# 先复制源码与前端目录，在镜像内构建 server/public，避免仓库里漏提交构建产物
COPY server ./server
COPY admin-web ./admin-web
COPY runner-preview ./runner-preview
COPY tools/build-public.js ./tools/build-public.js
RUN node tools/build-public.js && rm -rf admin-web runner-preview tools

RUN mkdir -p /app/server/data

ENV NODE_ENV=production \
    PORT=8080 \
    DEMO_AUTH=0

EXPOSE 8080

VOLUME ["/app/server/data"]

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]