FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.js ./
COPY src ./src
COPY public ./public
COPY ops/ot-drive-preflight.js ./ops/ot-drive-preflight.js
EXPOSE 8080
CMD ["node", "server.js"]
