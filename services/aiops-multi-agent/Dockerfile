FROM python:3.11-slim

WORKDIR /app

# Install dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY agent_coordinator.py .

# Create data directory for FAISS vectors
RUN mkdir -p /app/data/playbook_vectors

ENV PYTHONUNBUFFERED=1

CMD ["python", "agent_coordinator.py"]
