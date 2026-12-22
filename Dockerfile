# Builds the game and serves the static files with nginx. See "Run in Docker" in README.md.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# No scripts: `prepare` sets the git hooks, and there is no git repository here.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM nginx:1.29-alpine-slim
# One worker is plenty for static files; `auto` would start one per CPU of the host.
RUN sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
