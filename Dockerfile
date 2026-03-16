FROM oven/bun:1

WORKDIR /app

# Copy package files
COPY package.json bun.lock ./

# Install dependencies
RUN bun install --frozen-lockfile --production

# Copy application code
COPY index.ts tsconfig.json ./
COPY public ./public

# Expose port
EXPOSE 3000

# Start the application
CMD ["bun", "run", "start"]
