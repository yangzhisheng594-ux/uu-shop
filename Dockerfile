# UU优选 后端镜像（含运营后台静态页）
# 构建：docker build -t uu-shop-api .
# 运行：docker run -d -p 8080:8080 -v uu-data:/app/server/data \
#         -e DEMO_AUTH=0 -e WX_APPID=... -e WX_SECRET=... uu-shop-api
FROM node:22-alpine

WORKDIR /app

# server 目录已包含 lib/ 与构建好的 public/（运营后台 + 跑腿端页面）
COPY server ./server

RUN mkdir -p /app/server/data

ENV NODE_ENV=production \
    PORT=8080 \
    DEMO_AUTH=0

EXPOSE 8080

VOLUME ["/app/server/data"]

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
