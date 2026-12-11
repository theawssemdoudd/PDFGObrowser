FROM node:22-slim

ENV NODE_ENV=production \
    PORT=10000

RUN apt-get update && apt-get install -y --no-install-recommends \
    ghostscript \
    tesseract-ocr \
    tesseract-ocr-ara \
    tesseract-ocr-eng \
    fonts-dejavu-core \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY tsconfig.json server.ts ./
COPY src ./src
COPY public ./public

RUN npx tsc --noEmit false --outDir dist

EXPOSE 10000

CMD ["node", "dist/server.js"]
