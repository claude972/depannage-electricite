# Le site Next.js. Les adresses publiques sont inscrites à la construction : en changer = reconstruire.
FROM node:24-bookworm-slim AS construction
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE
ARG SITE_INDEXABLE=false
RUN npm run build && npm prune --omit=dev && rm -rf .next/cache

FROM node:24-bookworm-slim
WORKDIR /app
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_APP_URL
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
# Seulement ce qui sert à l'exécution. .next appartient à node : le site y écrit son cache.
COPY --from=construction --chown=node:node /app/.next ./.next
COPY --from=construction /app/node_modules ./node_modules
COPY --from=construction /app/public ./public
COPY --from=construction /app/package.json /app/next.config.ts ./
# next.config.ts le lit au démarrage.
COPY --from=construction /app/lib/security-headers.ts ./lib/security-headers.ts
COPY --from=construction /app/serveur/site.mjs ./serveur/site.mjs
USER node
EXPOSE 3000
CMD ["node", "serveur/site.mjs"]
