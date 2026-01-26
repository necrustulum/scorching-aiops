FROM python:3.12-slim

WORKDIR /app

# Copy requirements first (layer caching)
COPY requirements.txt .

# Install dependencies
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY causal_engine.py .

# Non-root user for security
RUN useradd -m -u 1000 aiops && chown -R aiops:aiops /app
USER aiops

# Healthcheck
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD python -c "import requests; requests.get('http://localhost:8080/health')" || exit 1

EXPOSE 8080

CMD ["python", "-u", "causal_engine.py"]
