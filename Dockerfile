FROM node:20-slim

# nginx (reverse proxy) + mysql client (startup migrations)
RUN apt-get update && apt-get install -y \
    default-mysql-client nginx \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Node deps
COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev

# App code
COPY . .

COPY docker-entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 8080 8181 8282

ENTRYPOINT ["entrypoint.sh"]
