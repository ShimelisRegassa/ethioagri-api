FROM node:22-alpine
WORKDIR /app

COPY package.json ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src
COPY database ./database

RUN npm run build && mkdir -p /app/.data/uploads

ENV NODE_ENV=production
ENV PORT=4000
ENV UPLOAD_DIR=/app/.data/uploads

EXPOSE 4000
CMD ["node", "dist/main.js"]
