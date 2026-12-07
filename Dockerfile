FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund
COPY server.js ./
COPY src ./src
COPY public ./public
EXPOSE 8080
CMD ["node", "server.js"]
