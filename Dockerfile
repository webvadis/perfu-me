# perfu.me standalone — imagem para o Render (Web Service Docker).
FROM oven/bun:1.4.4

WORKDIR /app

# Dependências primeiro (cache de camada). devDependencies entram porque o
# build do cliente usa bun-plugin-tailwind/tailwindcss.
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build

ENV NODE_ENV=production
# O Render injeta PORT; o servidor escuta em 0.0.0.0:$PORT.
EXPOSE 3000
CMD ["bun", "run", "start"]
