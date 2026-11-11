# Static server image: nginx + PopPitch config only. The app releases and the packages are
# published into a mounted folder (/srv/poppitch) by `npm run publish:server`.
FROM nginx:1.27-alpine
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY deploy/headers.conf /etc/nginx/snippets/poppitch-headers.conf
COPY deploy/types.conf /etc/nginx/types.d/poppitch-types.conf
COPY deploy/entrypoint.sh /docker-entrypoint.d/40-poppitch-auth.sh
RUN chmod +x /docker-entrypoint.d/40-poppitch-auth.sh
EXPOSE 80
