FROM node:20-bookworm-slim

WORKDIR /app

ENV NODE_ENV=production \
    DATA_DIR=/app/data

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

# Folder data (akan di-mount sebagai Volume di Railway)
RUN mkdir -p /app/data

CMD ["node", "index.js"]
