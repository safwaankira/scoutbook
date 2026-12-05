FROM node:22-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
ENV NODE_ENV=production DB_PATH=/data/scoutbook.db PORT=8080
EXPOSE 8080
CMD ["npx", "tsx", "src/index.ts"]
