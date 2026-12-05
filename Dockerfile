FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs study.mjs statistics.mjs ./
COPY public/ public/
COPY data/ data/
USER node
EXPOSE 3088
CMD ["node", "server.mjs"]
