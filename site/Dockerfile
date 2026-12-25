FROM node:22-alpine AS build
WORKDIR /work
COPY build.cjs main.css main.js ./
COPY copy/ ./copy/
COPY screens/ ./screens/
COPY Guide.html ./
ARG SITE_URL=http://localhost:8080/
RUN SITE_URL="$SITE_URL" node build.cjs

FROM nginx:alpine
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /work/public/ /srv/rearena/
USER nginx
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["nginx","-g","daemon off;"]
