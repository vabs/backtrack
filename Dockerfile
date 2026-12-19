FROM node:24-alpine
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY package.json server.js auth.js index.html ./
ENV HOST=0.0.0.0 PORT=3000 SESSION_DB=/data/sessions.sqlite
USER node
EXPOSE 3000
CMD ["node", "server.js"]
